// ============================================================================
// LA STRISCIA DELLE NOTTI (13/09/2026) — la logica pura, un pezzo solo per
// tutto il gestionale: la scheda prenotazione e, poi, la nuova prenotazione.
//
// Qui si decide COSA dice la striscia (una colonnina per notte: camera e letto
// in più) e COSA cambia quando Ania tocca una notte. Il disegno sta in
// components/StrisciaNotti.tsx; il salvataggio lo fa la pagina.
//
// Le regole di chi è libero, della capienza e dei letti della casa NON si
// riscrivono: vengono da lib/disponibilita (camereLibere), lib/lettiAggiuntivi
// (il pool dei due letti) e lib/tariffe (capienze e prezzi). I prezzi delle
// notti vengono da lib/prezzoNotti, gli sconti da lib/conto: qui non si
// inventa nessun listino.
//
// Niente Supabase, niente orologio: `oggi`, le camere e le altre prenotazioni
// arrivano dal chiamante.
// ============================================================================
import { camereLibere, elencoNomi, giorniTra, STATI_CHE_OCCUPANO, type CameraMinima, type PrenotazioneMinima } from './disponibilita.ts'
import { lettiOccupatiPerNotte, lettiLiberi, lettiPoolPrenotazione, lettoRipartito, costoLettoIntero, type AccordoLetto, type PrenotazioneLetti } from './lettiAggiuntivi.ts'
import { capienzaBase, capienzaCamera, tariffaCamera, totaleLetto } from './tariffe.ts'
import { giorniSoggiorno, nottiConLetto, prezzoPrenotazione, tariffaFormDaSalvato, fmtEuroBreve, type CameraTariffa } from './prezzoNotti.ts'
import { contoSoggiorno } from './conto.ts'
import { GIORNI_BREVI, GIORNI_LUNGHI } from './dateItaliane.ts'

// ── I pezzi che arrivano da fuori ───────────────────────────────────────────
export type CameraStriscia = CameraMinima & CameraTariffa & { id: string; name: string }

/** Un tratto di camera già salvato (una riga di bookings) */
export type SegmentoNotti = {
  id: string
  room_id?: string | null
  check_in: string
  check_out: string
  status: string
  num_guests?: number | string | null
  extra_bed?: boolean | null
  extra_bed_dates?: string[] | null
  discount_type?: string | null
  discount_value?: number | string | null
  /** l'accordo del letto: quanto e con che criterio (proposta 0048) */
  extra_bed_importo?: number | string | null
  extra_bed_criterio?: string | null
  price_per_night?: number | string | null
  /** gli importi già salvati: servono a capire se la riga è davvero da riscrivere */
  extra_bed_total?: number | string | null
  total_amount?: number | string | null
  rooms?: (CameraTariffa & { id?: string; name?: string | null }) | null
}

/** Una notte della striscia: cosa si vede e cosa si può cambiare */
export type NotteStriscia = {
  iso: string
  cameraId: string | null   // null = camera ancora da scegliere
  camera: string | null     // il nome («Lena»), «Lena + Amelia» con due camere insieme
  letto: boolean            // il letto in più è acceso questa notte
  listinoLetto?: number     // solo sulle nuove notti di Cambia date, anche zero (Lena in tre)
  dentro: boolean           // false = «non dorme qui», la notte non entra nel conto
  persone: number
  motivo: string | null     // perché la camera manca: «Lena è occupata»
  parallela: boolean        // due camere nelle stesse notti: non si cambia dalla striscia
}

/** Quello che serve per sapere chi è libero e quanti letti restano */
export type ContestoNotti = {
  camere: CameraStriscia[]
  /** le ALTRE prenotazioni (non questa) che toccano queste notti */
  altre: (PrenotazioneMinima & PrenotazioneLetti)[]
  /** gli ospiti della prenotazione: le persone delle notti col letto in più */
  ospiti: number
}

export const NESSUNA_NOTTE = 'Il soggiorno resterebbe senza nessuna notte'
export const SCONTO_DECADUTO = 'Con questa modifica il totale concordato non è più uno sconto: rivedilo dal comando «Sconto» del conto prima di spostare le notti'
export const CAMERA_MANCANTE = 'C’è una notte senza camera: scegli la camera prima di salvare'
export const TESTO_LIBERA = 'libera'

const giornoDopo = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
const round2 = (n: number) => Math.round(n * 100) / 100
const nomeDi = (s: SegmentoNotti) => (s.rooms?.name ?? '').trim()
const attivi = (segmenti: SegmentoNotti[]) => segmenti.filter(s => s.status !== 'annullata').sort((a, z) => a.check_in.localeCompare(z.check_in) || a.id.localeCompare(z.id))

// ── Come si legge una data ──────────────────────────────────────────────────
// Sopra la colonnina: «gio» e il numero del mese. Con più di sette notti lo
// spazio è poco e i due pezzi vanno incolonnati (Ania, 13/09/2026).
export const NOTTI_PER_RIGA_UNICA = 7
export const compatta = (quante: number) => quante > NOTTI_PER_RIGA_UNICA
export function giornoDellaNotte(iso: string): { giorno: string; numero: number } {
  const [a, m, g] = iso.split('-').map(Number)
  return { giorno: GIORNI_BREVI[new Date(Date.UTC(a, m - 1, g)).getUTCDay()], numero: g }
}
/** Il titolo del foglietto: «Sabato 12» */
export function titoloNotte(iso: string): string {
  const [a, m, g] = iso.split('-').map(Number)
  return `${GIORNI_LUNGHI[new Date(Date.UTC(a, m - 1, g)).getUTCDay()]} ${g}`
}

// ── Le notti, dai tratti già salvati ────────────────────────────────────────
// Una notte per ogni giorno fra il primo arrivo e l'ultima partenza. Le notti
// che nessun tratto copre sono la pausa di un soggiorno spezzato: «libera».
export function nottiDaSegmenti(segmenti: SegmentoNotti[]): NotteStriscia[] {
  const righe = attivi(segmenti)
  if (righe.length === 0) return []
  const primo = righe[0].check_in
  const ultimo = righe.reduce((m, s) => (s.check_out > m ? s.check_out : m), righe[0].check_out)
  const conLetto = new Map(righe.map(s => [s.id, new Set(nottiConLetto(s))]))
  return giorniTra(primo, ultimo).map(iso => {
    const dentro = righe.filter(s => s.check_in <= iso && iso < s.check_out)
    if (dentro.length === 0) {
      return { iso, cameraId: null, camera: null, letto: false, dentro: false, persone: 0, motivo: null, parallela: false }
    }
    const letto = dentro.some(s => conLetto.get(s.id)!.has(iso))
    const nomi = [...new Set(dentro.map(nomeDi).filter(Boolean))]
    const ospiti = Math.max(...dentro.map(s => Number(s.num_guests) || 1))
    return {
      iso,
      cameraId: dentro.length === 1 ? (dentro[0].room_id ?? dentro[0].rooms?.id ?? null) : null,
      camera: nomi.join(' + ') || null,
      letto,
      dentro: true,
      persone: letto ? ospiti : Math.min(ospiti, dentro.reduce((s, r) => s + capienzaBase(r.rooms), 0)),
      motivo: dentro.length === 1 && !nomi.length ? 'camera non più in elenco' : null,
      parallela: dentro.length > 1,
    }
  })
}

// ── Le notti di una prenotazione che si sta ancora scrivendo ────────────────
// Stesse notti, stessi colori, stesso foglietto: la differenza è che qui i
// periodi non sono ancora righe di bookings (lib/prenotazioneComposta).
export type PeriodoNotti = {
  id: string
  roomId: string | null
  checkIn: string
  checkOut: string
  ospiti: number
  nottiLetto: string[]
}
export function nottiDaPeriodi(periodi: PeriodoNotti[], camere: CameraStriscia[]): NotteStriscia[] {
  const ordinati = [...periodi].sort((a, z) => a.checkIn.localeCompare(z.checkIn))
  const out: NotteStriscia[] = []
  const visti = new Set<string>()
  for (const p of ordinati) {
    const camera = camere.find(c => c.id === p.roomId) ?? null
    for (const iso of giorniSoggiorno(p.checkIn, p.checkOut)) {
      if (visti.has(iso)) continue
      visti.add(iso)
      // Senza camera non c'è né letto né numero di ospiti: quelle due caselle
      // restano vuote, perché non vorrebbero dire niente (Ania, 15/09/2026).
      const letto = Boolean(camera) && p.nottiLetto.includes(iso)
      out.push({
        iso,
        cameraId: p.roomId,
        camera: camera?.name ?? null,
        letto,
        dentro: true,
        persone: camera ? (letto ? p.ospiti : Math.min(p.ospiti, capienzaBase(camera))) : 0,
        motivo: p.roomId && !camera ? 'camera non più in elenco' : null,
        parallela: false,
      })
    }
  }
  // le notti tolte («non dorme qui») lasciano un buco: si rimettono libere
  const tutti = out.map(n => n.iso).sort()
  if (tutti.length === 0) return out
  const completo: NotteStriscia[] = []
  for (const iso of giorniTra(tutti[0], giornoDopo(tutti[tutti.length - 1]))) {
    const c = out.find(n => n.iso === iso)
    completo.push(c ?? { iso, cameraId: null, camera: null, letto: false, dentro: false, persone: 0, motivo: null, parallela: false })
  }
  return completo
}

// ── Il riassunto in ottone sotto la striscia ────────────────────────────────
// «2 cambi camera · letto in più 4 notti». Le notti «libere» non contano: non
// interrompono il conto dei cambi e non entrano in quello del letto.
// Un cambio camera è il passaggio da una camera A a una camera B fra due
// notti CONSECUTIVE in cui la cliente dorme qui, e tutte e due le notti hanno
// una camera (Ania, 15/09/2026). Le notti ancora senza camera non contano —
// prima una camera sola in una notte sola faceva leggere «1 cambio camera» —
// e nemmeno le notti «non dorme qui», che non interrompono il confronto.
export function cambiCamera(notti: NotteStriscia[]): number {
  const dentro = notti.filter(n => n.dentro)
  let cambi = 0
  for (let i = 1; i < dentro.length; i++) {
    const prima = dentro[i - 1], ora = dentro[i]
    if (prima.camera && ora.camera && prima.camera !== ora.camera) cambi += 1
  }
  return cambi
}
// Dove disegnare il segno ⇄: fra le stesse due notti che contano un cambio.
export function segniDiCambio(notti: NotteStriscia[]): boolean[] {
  let prima: NotteStriscia | null = null
  return notti.map(n => {
    if (!n.dentro) return false
    const cambia = Boolean(prima?.camera && n.camera && n.camera !== prima.camera)
    prima = n
    return cambia
  })
}
// Se i cambi sono zero il riassunto non li nomina proprio: «nessun cambio
// camera» era una riga scritta per non dire niente (Ania, 15/09/2026).
export function riassuntoStriscia(notti: NotteStriscia[]): string {
  const cambi = cambiCamera(notti)
  const conLetto = notti.filter(n => n.dentro && n.letto).length
  const pezzi: string[] = []
  if (cambi > 0) pezzi.push(`${cambi} ${cambi === 1 ? 'cambio camera' : 'cambi camera'}`)
  if (conLetto > 0) pezzi.push(`letto in più ${conLetto === 1 ? '1 notte' : `${conLetto} notti`}`)
  return pezzi.join(' · ')
}

// ── Gli avvisi in rosso ─────────────────────────────────────────────────────
// UNA riga sola per tutte le notti rimaste senza camera, con scritto quali
// sono: «lun 14 e mar 15 senza camera: nessuna libera» (Ania, 14/09/2026 —
// quattro righe uguali per quattro notti non si leggevano). Il motivo si
// scrive quando è lo stesso per tutte.
export const SENZA_CAMERA = 'senza camera'
/** «lun 14», come sopra la colonnina */
export function etichettaNotteBreve(iso: string): string {
  const { giorno, numero } = giornoDellaNotte(iso)
  return `${giorno} ${numero}`
}
export function avvisiStriscia(notti: NotteStriscia[]): string[] {
  const senza = notti.filter(n => n.dentro && !n.camera)
  if (senza.length === 0) return []
  const quali = elencoNomi(senza.map(n => etichettaNotteBreve(n.iso)))
  // il motivo si scrive solo se è lo stesso per TUTTE: una notte senza motivo
  // (semplicemente non ancora scelta) non deve prendersi quello delle altre
  const motivi = new Set(senza.map(n => n.motivo ?? ''))
  const unico = motivi.size === 1 ? [...motivi][0] : ''
  return [`${quali} ${SENZA_CAMERA}${unico ? `: ${unico}` : ''}`]
}


// ── Chi è libero questa notte ───────────────────────────────────────────────
// Cambia date mostra tutte le camere attive distinguendo le occupate.
// Gli altri selettori continuano a ricevere solo quelle libere. La capienza
// rimane un avviso e non esclude camere dalla scelta.
export function camereDellaNottePerStato(iso: string, contesto: ContestoNotti, persone = 1) {
  return camereLibere(contesto.camere, contesto.altre, iso, giornoDopo(iso), persone)
}

export function camereDellaNotte(iso: string, contesto: ContestoNotti): CameraStriscia[] {
  return camereLibere(contesto.camere, contesto.altre, iso, giornoDopo(iso), 1).libere
}

/** «Ambra non basta per 3 persone» — avviso, mai un blocco */
export function avvisoCapienza(camera: CameraStriscia | null | undefined, persone: number): string | null {
  if (!camera || persone <= capienzaCamera(camera)) return null
  return `${camera.name} non basta per ${persone} ${persone === 1 ? 'persona' : 'persone'}`
}

// ── Il letto in più di questa notte ─────────────────────────────────────────
// I letti di casa sono due in tutto (lib/lettiAggiuntivi): se in quella notte
// sono già impegnati altrove, «Sì» resta spento.
export const LETTO_NON_DISPONIBILE = 'non disponibile'
export function lettoDisponibileNotte(iso: string, cameraId: string | null, contesto: ContestoNotti): boolean {
  const occupate = contesto.altre.filter(a => STATI_CHE_OCCUPANO.has(a.status))
  const presi = lettiOccupatiPerNotte(occupate)
  const servono = Math.max(1, lettiPoolPrenotazione({ room_id: cameraId, num_guests: contesto.ospiti, extra_bed: true }))
  return lettiLiberi(presi, iso) >= servono
}

// Quante persone dormono in quella camera col letto in più: gli ospiti del
// soggiorno, ma mai oltre quello che la camera tiene (Amelia due, Lena
// quattro). È questo numero a decidere tariffa e prezzo del letto.
export function personeColLetto(camera: CameraStriscia | null | undefined, ospiti: number): number {
  return Math.min(ospiti, capienzaCamera(camera))
}

// Il prezzo accanto a «Sì», sempre quello che il conto applicherà davvero:
//  · «10 €»          il letto si paga (regole di lib/tariffe, o l'importo
//                    scelto da Ania sul blocco del letto);
//  · «compreso»      il posto è già nel prezzo (Lena venduta come tripla);
//  · «compreso» anche quando il letto è in più ma le persone ci stanno lo
//    stesso (due che vogliono dormire separate): il conto non cambia, e se va
//    fatto pagare si fa dal foglio «Tariffe» del conto (17/09/2026).
export const LETTO_COMPRESO = 'compreso'
/** Il costo accanto a «Sì»: «10 €» oppure «compreso» quando non si paga.
 *  `scelto` è quello che Ania ha deciso sopra, sul blocco del letto: è quello
 *  che il conto applica davvero, quindi è quello che si scrive (15/09/2026;
 *  prima diceva «senza aggiunta», che non si capiva). */
export function prezzoLettoNotte(
  camera: CameraStriscia | null | undefined, ospiti: number,
  scelto?: { importo: number | null; criterio: 'notte' | 'ogni4' | 'totale' } | null,
): string {
  const persone = personeColLetto(camera, ospiti)
  const daRegole = totaleLetto(camera, persone, 1)
  const importo = scelto?.importo ?? daRegole
  if (!importo || importo <= 0) return LETTO_COMPRESO
  const criterio = scelto?.criterio ?? 'notte'
  if (criterio === 'ogni4') return `${fmtEuroBreve(importo)} ogni 4 notti`
  if (criterio === 'totale') return `${fmtEuroBreve(importo)} in tutto`
  return fmtEuroBreve(importo)
}

// ── Quando il letto non si può spegnere ────────────────────────────────────
// Con più persone di quante la camera ne tenga senza, il letto serve per
// forza: «No» resta spento e accanto c'è scritto perché. Gli ospiti NON si
// abbassano da soli (Ania, 15/09/2026: letto e ospiti si annullavano a vicenda).
export function lettoObbligatorio(camera: CameraStriscia | null | undefined, persone: number): boolean {
  return Boolean(camera) && persone > capienzaBase(camera)
}
export function motivoLettoObbligatorio(camera: CameraStriscia | null | undefined, persone: number): string | null {
  if (!lettoObbligatorio(camera, persone)) return null
  return `servono ${persone} posti in ${camera!.name}`
}

// ── Le tre modifiche del foglietto ──────────────────────────────────────────
// Pure: tornano una striscia nuova, non toccano quella di prima.
// Le persone della notte NON si scelgono a mano: sono quelle del soggiorno
// (regola di sempre, lib/prezzoNotti). Nelle notti col letto in più ci sono
// tutti gli ospiti, nelle altre quelli che la camera tiene senza letto.
export function cambiaCamera(notti: NotteStriscia[], iso: string, camera: CameraStriscia, contesto: ContestoNotti): NotteStriscia[] {
  return notti.map(n => {
    if (n.iso !== iso) return n
    // una notte che non aveva camera non aveva nemmeno un numero: appena la
    // riceve, prende quello che vale per tutto il soggiorno
    const persone = n.dentro && n.persone > 0 ? n.persone : contesto.ospiti
    // Se le persone di questa notte non ci stanno senza letto, il letto si
    // accende da solo — come fa la nuova prenotazione — purché ce ne sia uno.
    const letto = n.letto || (persone > capienzaBase(camera) && lettoDisponibileNotte(iso, camera.id, contesto))
    return {
      ...n, cameraId: camera.id, camera: camera.name, dentro: true, motivo: null, parallela: false,
      letto, persone: letto ? persone : Math.min(persone, capienzaBase(camera)),
    }
  })
}

// Il letto di UNA notte.
//
// Nella SCHEDA il letto è anche il modo di dire «questa notte dormono in
// tre»: lì accendendolo le persone salgono a quelle della prenotazione.
// Nella pagina di inserimento, invece, le persone della notte hanno il loro
// − e il loro +: allora il letto non le tocca MAI, o i due comandi si
// annullano a vicenda (Ania, 15/09/2026). Lo dice `ospitiAParte`.
// Se il letto serve per forza, spegnerlo non fa niente: è la pastiglia «No»
// a restare spenta, con scritto perché.
export function cambiaLetto(
  notti: NotteStriscia[], iso: string, acceso: boolean, contesto: ContestoNotti,
  opzioni: { ospitiAParte?: boolean } = {},
): NotteStriscia[] {
  return notti.map(n => {
    if (n.iso !== iso) return n
    const camera = contesto.camere.find(c => c.id === n.cameraId) ?? null
    if (opzioni.ospitiAParte) {
      // il letto serve per forza: «No» non fa niente, e gli ospiti non calano
      if (!acceso && lettoObbligatorio(camera, n.persone)) return n
      return { ...n, letto: acceso }
    }
    return {
      ...n, letto: acceso,
      persone: acceso ? personeColLetto(camera, contesto.ospiti) : Math.min(contesto.ospiti, capienzaBase(camera)),
    }
  })
}

// Gli ospiti di UNA notte: il letto si accende da sé quando superano quello
// che la camera tiene senza. Usata dal foglietto nella pagina di inserimento,
// dove le persone di una notte si scelgono col − e col +.
export function cambiaOspitiNotte(notti: NotteStriscia[], iso: string, quanti: number, contesto: ContestoNotti): NotteStriscia[] {
  return notti.map(n => {
    if (n.iso !== iso) return n
    const camera = contesto.camere.find(c => c.id === n.cameraId) ?? null
    const persone = Math.max(1, Math.min(quanti, capienzaCamera(camera)))
    // il letto si accende da solo quando serve, e poi RESTA: tornando a due
    // persone non si spegne da sé, perché può essere stato voluto
    return { ...n, persone, letto: n.letto || persone > capienzaBase(camera) }
  })
}

// «Solo questa notte» oppure «da qui in poi»: sono una SCELTA, non due tasti
// che fanno qualcosa una volta sola (Ania, 15/09/2026). Perciò si parte sempre
// da com'erano le notti PRIMA del cambio: tornando su «solo questa notte» le
// notti dopo tornano esattamente com'erano, eccezioni messe a mano comprese.
export function ospitiDaNotte(
  prima: NotteStriscia[], iso: string, quanti: number, daQui: boolean, contesto: ContestoNotti,
): NotteStriscia[] {
  let fatte = cambiaOspitiNotte(prima, iso, quanti, contesto)
  if (!daQui) return fatte
  for (const dopo of fatte.filter(n => n.iso > iso && n.dentro).map(n => n.iso)) {
    fatte = cambiaOspitiNotte(fatte, dopo, quanti, contesto)
  }
  return fatte
}

// Il letto AUTOMATICO (17/09/2026, la regola della scheda attuale): se il letto
// si è acceso da sé salendo di persone (Allegra da 2 a 3), tornando giù si
// spegne da sé; un letto messo a mano («Sì» con due persone, per chi vuole
// letti separati) resta. `lettoAuto` è la memoria di chi chiama: vero finché
// il letto acceso è quello automatico.
// Quando si riapre una notte salvata, il letto necessario alla sua capienza
// torna automatico. Prima questa informazione si perdeva alla chiusura del
// foglio: ridurre gli ospiti lasciava il letto acceso come se fosse manuale.
// Un letto già facoltativo (es. due persone in Allegra) resta invece manuale.
export function lettoAutomaticoDellaNotte(notti: NotteStriscia[], iso: string, contesto: ContestoNotti): boolean {
  const notte = notti.find(n => n.iso === iso)
  const camera = contesto.camere.find(c => c.id === notte?.cameraId) ?? null
  return Boolean(notte?.dentro && notte.letto && lettoObbligatorio(camera, notte.persone))
}

export function cambiaOspitiConLettoAuto(
  notti: NotteStriscia[], iso: string, quanti: number, contesto: ContestoNotti, lettoAuto: boolean,
): { notti: NotteStriscia[]; lettoAuto: boolean } {
  const prima = notti.find(n => n.iso === iso)
  const fatte = cambiaOspitiNotte(notti, iso, quanti, contesto)
  const dopo = fatte.find(n => n.iso === iso)
  if (!prima || !dopo) return { notti: fatte, lettoAuto }
  if (!prima.letto && dopo.letto) return { notti: fatte, lettoAuto: true }
  const camera = contesto.camere.find(c => c.id === dopo.cameraId) ?? null
  if (lettoAuto && dopo.letto && dopo.persone <= capienzaBase(camera)) {
    return { notti: fatte.map(n => (n.iso === iso ? { ...n, letto: false } : n)), lettoAuto: false }
  }
  return { notti: fatte, lettoAuto }
}

// «Da qui in poi» nella scheda: le notti dopo prendono le persone della notte
// aperta (ognuna entro quello che la sua camera tiene); il letto si accende
// dove serve e, se nella notte aperta è spento, si spegne dove non serve più.
export function ospitiDaQuiInPoi(notti: NotteStriscia[], iso: string, contesto: ContestoNotti): NotteStriscia[] {
  const aperta = notti.find(n => n.iso === iso)
  if (!aperta || !aperta.dentro) return notti
  let fatte = notti
  for (const dopo of notti.filter(n => n.iso > iso && n.dentro).map(n => n.iso)) {
    fatte = cambiaOspitiNotte(fatte, dopo, aperta.persone, contesto)
    if (!aperta.letto) {
      fatte = fatte.map(n => {
        if (n.iso !== dopo || !n.letto) return n
        const camera = contesto.camere.find(c => c.id === n.cameraId) ?? null
        return n.persone <= capienzaBase(camera) ? { ...n, letto: false } : n
      })
    }
  }
  return fatte
}

export function nonDormeQui(notti: NotteStriscia[], iso: string): NotteStriscia[] {
  return notti.map(n => (n.iso === iso
    ? { ...n, dentro: false, letto: false, cameraId: null, camera: null, persone: 0, motivo: null, parallela: false }
    : n))
}

// ── Dalle notti ai tratti da salvare ────────────────────────────────────────
// Notti attaccate con la stessa camera = un tratto solo (una riga di bookings).
export type BloccoNotti = { cameraId: string; camera: string; check_in: string; check_out: string; nottiLetto: string[]; ospiti: number }
// Un tratto salvato porta UN numero di ospiti, e le notti senza letto valgono
// da sole quelle che la camera tiene: «tre persone solo martedì» si scrive
// benissimo con num_guests 3 e il letto acceso quel giorno.
// A imporre il numero sono quindi soltanto le notti COL letto: due notti col
// letto e persone diverse (tre e quattro in Lena) devono stare in tratti
// diversi, o il numero più alto si mangia l'altro (rilievo del 15/09/2026).
// Lo stesso vale per una notte con MENO persone di quante la camera ne tenga
// (una sola in una matrimoniale, 28/09/2026): accanto a una notte in due
// deve stare in un tratto suo, o il due si mangia l'uno e riletta la
// prenotazione torna a due ospiti. Una notte senza letto e alla capienza
// della camera, invece, sta bene in qualunque tratto con ALMENO quelle persone.
export function numeroCheImpone(n: NotteStriscia): number | null {
  if (n.letto) return n.persone
  return n.persone > 0 && n.persone < capienzaBase({ name: n.camera }) ? n.persone : null
}
/** Il vincolo di un tratto: il numero esatto imposto (o nessuno) e il minimo di persone */
export type VincoloOspiti = { esatto: number | null; minimo: number }
export function siAttacca(v: VincoloOspiti, n: NotteStriscia): boolean {
  const esatto = numeroCheImpone(n)
  if (esatto !== null) return (v.esatto === null || v.esatto === esatto) && esatto >= v.minimo
  return v.esatto === null || v.esatto >= n.persone
}
export function conNotte(v: VincoloOspiti, n: NotteStriscia): VincoloOspiti {
  return { esatto: v.esatto ?? numeroCheImpone(n), minimo: Math.max(v.minimo, n.persone) }
}

export function blocchiDaNotti(notti: NotteStriscia[]): BloccoNotti[] {
  const out: { blocco: BloccoNotti; vincolo: VincoloOspiti }[] = []
  for (const n of notti) {
    if (!n.dentro || !n.cameraId) continue
    const ultimo = out[out.length - 1]
    if (ultimo && ultimo.blocco.cameraId === n.cameraId && ultimo.blocco.check_out === n.iso
      && siAttacca(ultimo.vincolo, n)) {
      ultimo.blocco.check_out = giornoDopo(n.iso)
      ultimo.vincolo = conNotte(ultimo.vincolo, n)
      ultimo.blocco.ospiti = ultimo.vincolo.esatto ?? ultimo.vincolo.minimo
      if (n.letto) ultimo.blocco.nottiLetto.push(n.iso)
      continue
    }
    out.push({
      blocco: { cameraId: n.cameraId, camera: n.camera ?? '', check_in: n.iso, check_out: giornoDopo(n.iso), nottiLetto: n.letto ? [n.iso] : [], ospiti: n.persone },
      vincolo: conNotte({ esatto: null, minimo: 0 }, n),
    })
  }
  return out.map(x => x.blocco)
}

export type CampiTratto = {
  room_id: string
  check_in: string
  check_out: string
  num_guests: number
  extra_bed: boolean
  extra_bed_dates: string[]
  price_per_night: number
  extra_bed_total: number
  total_amount: number
  discount_type?: string | null
  discount_value?: number | string | null
  /** l'accordo del letto si porta dietro: importo e criterio vanno insieme */
  extra_bed_importo?: number | null
  extra_bed_criterio?: string | null
}

/** Un tratto del piano, com'è PRIMA dello sconto: serve al foglio «Il
 *  soggiorno si allunga» (17/09/2026) per scrivere il conto pieno e le scelte
 *  sullo sconto. Ci sono tutti i blocchi, anche quelli che non si riscrivono. */
export type TrattoPiano = {
  cameraId: string
  camera: string
  check_in: string
  check_out: string
  notti: number
  /** la tariffa a notte (quella concordata se il tratto resta com'era) */
  aNotte: number
  /** il letto in più di tutto il tratto */
  letto: number
  /** tariffa × notti + letto, in centesimi */
  pienoCent: number
  /** in quante notti del tratto c'è il letto in più */
  nottiLetto: number
  /** L'accordo effettivo di questo tratto, anche per il prezzo del tasto Sì. */
  accordoLetto?: AccordoLetto | null
}

/** Come si vuole lo sconto DOPO la modifica, deciso dal foglio di conferma
 *  (17/09/2026) al posto di quello ereditato dalle righe salvate:
 *  - `nessuno`: niente sconto, ogni tratto a prezzo pieno;
 *  - `per_notte`: tanti euro (in centesimi) tolti da OGNI notte;
 *  - `finale`: il totale concordato della LINEA (centesimi), ripartito fra i tratti. */
export type ScontoScelto =
  | { tipo: 'nessuno' }
  | { tipo: 'per_notte'; centANotte: number }
  | { tipo: 'percentuale'; percento: number }
  | { tipo: 'finale'; totaleCent: number }

export type PianoNotti = {
  aggiorna: { id: string; campi: CampiTratto }[]
  crea: CampiTratto[]
  annulla: string[]
  errore: string | null
  tratti: TrattoPiano[]
  /** un prezzo concordato a mano non si può portare da solo nel piano
   *  (date, camera o tariffa cambiate, tratto nuovo o tolto): va confermato
   *  nel foglio del prezzo. Vale con e senza scelta. */
  concordatoDubbio?: boolean
}

// ── Il prezzo concordato a mano (30/09/2026, audit Codex R5) ───────────────
// Righe vecchie o scritte a mano: nessuno sconto registrato, ma total_amount
// diverso da tariffa × notti + letto. È un prezzo preso con la cliente e il
// listino non gli si riscrive sopra in silenzio. Senza cambiare niente non si
// scrive nulla; cambiando solo il letto (o persone che non cambiano tariffa)
// si sposta solo il supplemento; date, camera, tariffa, tratti nuovi o tolti
// passano dal foglio «Il soggiorno cambia», dove il prezzo si sceglie.
export const PREZZO_CONCORDATO_DA_CONFERMARE = 'Questa prenotazione ha un prezzo concordato a mano: con queste modifiche il nuovo prezzo va confermato. Riapri la modifica e conferma il prezzo.'
export const ACCORDI_MISTI_DA_VERIFICARE = 'Gli accordi del letto di queste notti sono ambigui: nessun prezzo è stato cambiato. Per continuare serve verificare gli importi e le notti degli accordi originali.'
export const PREZZO_CONCORDATO_NEGATIVO = 'Con questo letto il prezzo concordato andrebbe sotto zero: rivedi il prezzo prima di salvare.'

/** In centesimi: il totale salvato meno tariffa × notti + letto, per una riga
 *  SENZA sconto registrato (0 se c'è uno sconto, o se il totale manca). */
export function differenzaConcordata(s: { check_in?: string; check_out?: string; price_per_night?: number | string | null; extra_bed_total?: number | string | null; discount_type?: string | null; total_amount?: number | string | null; status?: string | null }): number {
  if (s.status === 'annullata' || s.discount_type) return 0
  if (s.total_amount === null || s.total_amount === undefined || s.total_amount === '') return 0
  const salvato = Math.round(Number(s.total_amount) * 100)
  if (!Number.isFinite(salvato)) return 0
  const listino = contoSoggiorno({ check_in: s.check_in, check_out: s.check_out, price_per_night: s.price_per_night, extra_bed_total: s.extra_bed_total }).totale
  return salvato - Math.round(listino * 100)
}

// Il tratto già salvato che assomiglia di più a un blocco: quello con più
// notti in comune, a parità di notti quello della stessa camera. Così una
// modifica piccola resta un aggiornamento e non cancella e ricrea righe.
function abbina(blocco: BloccoNotti, liberi: SegmentoNotti[]): SegmentoNotti | null {
  let scelto: SegmentoNotti | null = null
  let punti = 0
  for (const s of liberi) {
    const comuni = giorniSoggiorno(s.check_in, s.check_out).filter(g => g >= blocco.check_in && g < blocco.check_out).length
    if (comuni === 0) continue
    const punteggio = comuni * 2 + ((s.room_id ?? s.rooms?.id) === blocco.cameraId ? 1 : 0)
    if (punteggio > punti) { punti = punteggio; scelto = s }
  }
  return scelto
}

// Il blocco è esattamente il tratto già salvato? Stessa camera, stesse date,
// stesse notti col letto e stesse persone.
function uguale(b: BloccoNotti, s: SegmentoNotti): boolean {
  const letto = nottiConLetto(s)
  return (s.room_id ?? s.rooms?.id) === b.cameraId
    && s.check_in === b.check_in && s.check_out === b.check_out
    && (Number(s.num_guests) || 1) === b.ospiti
    && letto.length === b.nottiLetto.length
    && [...letto].sort().every((g, i) => g === [...b.nottiLetto].sort()[i])
}

/**
 * Il piano di salvataggio: cosa aggiornare, cosa creare, cosa annullare.
 * I prezzi vengono da lib/prezzoNotti (listino della camera di quella notte,
 * scelta di Ania del 13/09/2026) e lo sconto della riga da lib/conto.
 */
export function pianoNotti(notti: NotteStriscia[], segmenti: SegmentoNotti[], contesto: ContestoNotti, scelta?: ScontoScelto): PianoNotti {
  const vuoto: PianoNotti = { aggiorna: [], crea: [], annulla: [], errore: null, tratti: [] }
  if (notti.some(n => n.dentro && !n.cameraId)) return { ...vuoto, errore: CAMERA_MANCANTE }
  const righe = attivi(segmenti)
  const liberi = [...righe]

  // ── L'accordo del letto è della PRENOTAZIONE, non del tratto ─────────────
  // Si legge dalle righe salvate (proposta 0048) e si riparte fra i blocchi in
  // proporzione alle notti col letto: «30 € in tutto» restano 30, «ogni 4
  // notti» non ricomincia a ogni tratto (rilievo del 15/09/2026).
  const accordi = righe.filter(s => s.extra_bed_criterio && s.extra_bed_importo != null)
  const conAccordo = accordi[0]
  // La nuova prenotazione registra anche i supplementi automatici: Lena in
  // tre ha 0, in quattro 10. Non sono un unico accordo da estendere a tutte
  // le notti: prendere il primo perde o aggiunge il supplemento delle altre.
  const listiniDiversi = new Set(accordi.map(s => `${s.extra_bed_criterio}:${Number(s.extra_bed_importo)}`)).size > 1
    && new Set(accordi.map(s => s.room_id ?? s.rooms?.id)).size === 1
    && accordi.every(s => s.extra_bed_criterio === 'notte'
      && Number(s.extra_bed_importo) === totaleLetto(contesto.camere.find(c => c.id === s.room_id), Number(s.num_guests) || 1, 1))
  const accordoDi = (riga: SegmentoNotti | null): AccordoLetto | null => riga?.extra_bed_criterio && riga.extra_bed_importo != null
    ? { importo: Number(riga.extra_bed_importo), criterio: riga.extra_bed_criterio as AccordoLetto['criterio'] } : null
  const chiave = (accordo: AccordoLetto | null) => accordo ? `${accordo.criterio}:${accordo.importo}` : 'listino'
  // Gli accordi uniformi restano del soggiorno intero. Solo in presenza di
  // regole diverse e di un vero accordo fuori listino servono ambiti distinti.
  // Le righe senza accordo NON ereditano quello manuale di un'altra riga.
  const misti = !listiniDiversi && new Set(righe.map(r => chiave(accordoDi(r)))).size > 1
    && (new Set(accordi.map(r => chiave(accordoDi(r)))).size > 1
      || righe.some(r => !accordoDi(r) && nottiConLetto(r).length > 0)
      || accordi.some(r => nottiConLetto(r).length === 0 || r.extra_bed_criterio !== 'notte'
        || Number(r.extra_bed_importo) !== totaleLetto(contesto.camere.find(c => c.id === (r.room_id ?? r.rooms?.id)), Number(r.num_guests) || 1, 1)))
  const fissiRipetuti = accordi.some(r => r.extra_bed_criterio !== 'notte'
    && accordi.filter(a => chiave(accordoDi(a)) === chiave(accordoDi(r))).length > 1)
  const ambiti = misti || fissiRipetuti
  if (ambiti && notti.some(n => {
    if (!n.dentro) return false
    const candidate = righe.filter(r => r.check_in <= n.iso && n.iso < r.check_out)
    return candidate.length > 1 && candidate.filter(r => (r.room_id ?? r.rooms?.id) === n.cameraId).length !== 1
  })) return { ...vuoto, errore: ACCORDI_MISTI_DA_VERIFICARE }
  const origineNotte = (n: NotteStriscia) => {
    const candidate = righe.filter(r => r.check_in <= n.iso && n.iso < r.check_out)
    if (candidate.length > 0) return candidate.find(r => (r.room_id ?? r.rooms?.id) === n.cameraId) ?? candidate[0]
    // Come per un accordo uniforme: allungare al bordo continua il tratto
    // adiacente, col SUO accordo. Non prende quello di un altro periodo.
    const ordinate = [...righe].sort((a, b) => a.check_in.localeCompare(b.check_in))
    if (ordinate[0] && n.iso < ordinate[0].check_in) return ordinate[0]
    const ultima = [...righe].sort((a, b) => b.check_out.localeCompare(a.check_out))[0]
    if (ultima && n.iso >= ultima.check_out) return ultima
    return null
  }
  if (ambiti && notti.some(n => n.dentro && !origineNotte(n))) return { ...vuoto, errore: ACCORDI_MISTI_DA_VERIFICARE }
  // Non fondere notti con prezzi/accordi diversi solo perché ospiti e camera
  // coincidono. La provenienza resta nelle date dei tratti già salvati.
  // Una notte nuova non eredita il supplemento di un’altra camera.
  // Se nella stessa camera ci sono letti già contabilizzati a un prezzo
  // diverso, separiamo i tratti per non ricalcolare le vecchie notti.
  const listini = new Map(notti.filter(n => n.letto && n.listinoLetto != null).map(n => [n.iso, n.listinoLetto!]))
  const porzioni: { origine: string | null; notti: NotteStriscia[] }[] = []
  for (const n of notti) {
    const listino = listini.get(n.iso)
    const separa = listino != null && righe.some(r => {
      if ((r.room_id ?? r.rooms?.id) !== n.cameraId || !nottiConLetto(r).length) return false
      const accordo = accordoDi(r)
      return !accordo || accordo.criterio !== 'notte' || accordo.importo !== listino
    })
    const origine = separa ? 'listino:' + listino : ambiti ? origineNotte(n)?.id ?? null : null
    const ultima = porzioni[porzioni.length - 1]
    if (ultima && ultima.origine === origine) ultima.notti.push(n)
    else porzioni.push({ origine, notti: [n] })
  }
  const blocchi = porzioni.flatMap(p => blocchiDaNotti(p.notti))
  if (blocchi.length === 0) return { ...vuoto, errore: NESSUNA_NOTTE }
  const accordoLetto = !listiniDiversi ? accordoDi(conAccordo ?? null) : null
  const accordiPerBlocco = blocchi.map((b): AccordoLetto | null => {
    const nuova = b.nottiLetto.find(iso => listini.has(iso))
    if (nuova) return { importo: listini.get(nuova)!, criterio: 'notte' }
    return ambiti
      ? accordoDi(origineNotte(notti.find(n => n.iso === b.check_in && n.cameraId === b.cameraId)!))
      : accordoLetto
  })
  const lettoPerBlocco: (number | null)[] = blocchi.map(() => null)
  // Uno stesso «30 in tutto» o «ogni4» non riparte a ogni taglio: si divide
  // solo fra i blocchi del SUO accordo, lasciando gli altri al proprio prezzo.
  const origini = blocchi.map(b => origineNotte(notti.find(n => n.iso === b.check_in && n.cameraId === b.cameraId)!))
  const stessiCentesimi = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.round(v * 100) === Math.round(b[i] * 100))
  for (const k of new Set(accordiPerBlocco.filter(a => a !== null).map(chiave))) {
    const indici = accordiPerBlocco.flatMap((a, i) => a && chiave(a) === k ? [i] : [])
    const accordo = accordiPerBlocco[indici[0]]!
    let quote = lettoRipartito(accordo, indici.map(i => blocchi[i].nottiLetto.length))
    const originiAccordo = righe.filter(r => chiave(accordoDi(r)) === k)
    if (ambiti && accordo.criterio !== 'notte' && originiAccordo.length > 1) {
      // Due «30 in tutto» possono essere un accordo condiviso (15+15) oppure
      // due accordi distinti (30+30). Usare le quote realmente salvate, mai
      // dedurre l'identità dal solo importo. Sottrarre le differenze camera
      // perché extra_bed_total contiene anche quelle.
      const nottiPrima = originiAccordo.map(r => nottiConLetto(r).length)
      const quotePrima = originiAccordo.map(r => {
        const camera = contesto.camere.find(c => c.id === (r.room_id ?? r.rooms?.id))
        const prezzo = prezzoPrenotazione(camera, { check_in: r.check_in, check_out: r.check_out, num_guests: r.num_guests, extra_bed: r.extra_bed, extra_bed_dates: r.extra_bed_dates })
        const differenze = prezzo.notti.reduce((s, n) => s + n.tariffa, 0) - prezzo.prezzoNotte * prezzo.notti.length
        return r.extra_bed_total == null ? NaN : round2(Number(r.extra_bed_total) - differenze)
      })
      // Per un accordo uniforme vale la convenzione condivisa già approvata:
      // vecchie quote possono non essere proporzionali (ogni4: 20+20 su5notti).
      // È distinto solo se le somme salvate lo provano, non dal solo importo.
      const uniformeCondiviso = !misti && stessiCentesimi([quotePrima.reduce((s, q) => s + q, 0)], [costoLettoIntero(accordo, nottiPrima.reduce((s, n) => s + n, 0))])
      const condiviso = uniformeCondiviso || stessiCentesimi(quotePrima, lettoRipartito(accordo, nottiPrima))
      const distinti = !uniformeCondiviso && stessiCentesimi(quotePrima, nottiPrima.map(n => costoLettoIntero(accordo, n)))
      const separate = indici.map(() => 0)
      for (const r of originiAccordo) {
        const posizioni = indici.flatMap((i, pos) => origini[i]?.id === r.id ? [pos] : [])
        const fette = lettoRipartito(accordo, posizioni.map(pos => blocchi[indici[pos]].nottiLetto.length))
        posizioni.forEach((pos, q) => { separate[pos] = fette[q] })
      }
      if (!condiviso && !distinti) return { ...vuoto, errore: ACCORDI_MISTI_DA_VERIFICARE }
      if (distinti && !condiviso) quote = separate
      else if (distinti && condiviso && !stessiCentesimi(quote, separate)) {
        return { ...vuoto, errore: ACCORDI_MISTI_DA_VERIFICARE }
      }
    }
    indici.forEach((i, q) => { lettoPerBlocco[i] = quote[q] })
  }

  // ── Lo sconto è della PRENOTAZIONE ───────────────────────────────────────
  // Prima lo prendeva solo il blocco che aveva una riga di origine abbinata, e
  // i tratti nuovi restavano a prezzo pieno (rilievo del 15/09/2026). Adesso
  // vale per tutti: la percentuale segue le notti; il totale concordato, che
  // non si può spezzare, diventa la percentuale che dà quel totale.
  const conSconto = righe.find(s => s.discount_type && s.discount_value != null)
  const scontoPercentuale = conSconto?.discount_type === 'percentage' ? Number(conSconto.discount_value) || 0 : null
  // Il totale concordato si porta a quote sulle righe (una quota per tratto):
  // riletto, è la loro SOMMA. Prima diventava una percentuale arrotondata e i
  // centesimi si perdevano a ogni modifica (secondo controllo del 15/09/2026).
  const quoteConcordate = righe.filter(s => s.discount_type === 'target_total' && s.discount_value != null)
  const scontoConcordato = quoteConcordate.length > 0
    ? round2(quoteConcordate.reduce((t, s) => t + (Number(s.discount_value) || 0), 0))
    : null

  // il prezzo pieno di ogni blocco, prima di sapere lo sconto
  const pieni = blocchi.map((b, i) => {
    const camera = contesto.camere.find(c => c.id === b.cameraId)
    if (!camera) return null
    const origine = abbina(b, righe)
    const prezzo = prezzoPrenotazione(camera, {
      check_in: b.check_in, check_out: b.check_out, num_guests: b.ospiti, extra_bed_dates: b.nottiLetto,
    })
    // La tariffa concordata NON si riscrive col listino: se il blocco resta
    // nella stessa camera con le stesse persone, resta quella salvata
    // (rilievo del 15/09/2026: 60 € concordati tornavano 80 di listino).
    // Stessa gente vuol dire anche «stesso listino»: una persona sola in una
    // matrimoniale paga la camera come in due, quindi passando da 2 a 1 la
    // tariffa salvata resta (regola fissa n. 6, 28/09/2026).
    const stessaCameraStessaGente = origine
      && origine.room_id === b.cameraId
      && ((Number(origine.num_guests) || 1) === b.ospiti
        || tariffaCamera(camera, Number(origine.num_guests) || 1).prezzoNotte === tariffaCamera(camera, b.ospiti).prezzoNotte)
      && origine.price_per_night != null
    // Una riga mista Lena 2→3 salva base 80 e la differenza nelle notti.
    // Spezzandola in una notte tutta in 3/4 la nuova base è 90: preservare
    // l'eventuale scarto concordato, non scambiare la vecchia base per sconto.
    const baseOrigine = origine ? prezzoPrenotazione(camera, {
      check_in: origine.check_in, check_out: origine.check_out, num_guests: origine.num_guests,
      extra_bed: origine.extra_bed, extra_bed_dates: origine.extra_bed_dates,
    }).prezzoNotte : prezzo.prezzoNotte
    const aNotte = stessaCameraStessaGente
      ? round2(tariffaFormDaSalvato(camera, origine!) + prezzo.prezzoNotte - baseOrigine)
      : prezzo.prezzoNotte
    // Il resto oltre alla tariffa base include sia il letto sia la tariffa
    // maggiore delle notti con più ospiti: un accordo sul letto sostituisce
    // soltanto la prima voce, non cancella la seconda.
    const differenzaTariffe = round2(prezzo.notti.reduce((somma, n) => somma + n.tariffa, 0) - prezzo.prezzoNotte * prezzo.notti.length)
    const letto = lettoPerBlocco[i] !== null ? round2(lettoPerBlocco[i]! + differenzaTariffe) : prezzo.lettoTotale
    const camere = round2(aNotte * giorniTra(b.check_in, b.check_out).length)
    return { camera, aNotte, letto, pieno: round2(camere + letto) }
  })
  if (pieni.some(x => x === null)) return { ...vuoto, errore: CAMERA_MANCANTE }
  const pienoTotale = pieni.reduce((s, x) => s + x!.pieno, 0)
  const tratti: TrattoPiano[] = blocchi.map((b, i) => ({
    cameraId: b.cameraId, camera: b.camera, check_in: b.check_in, check_out: b.check_out,
    notti: giorniTra(b.check_in, b.check_out).length,
    aNotte: pieni[i]!.aNotte, letto: pieni[i]!.letto, pienoCent: Math.round(pieni[i]!.pieno * 100), nottiLetto: b.nottiLetto.length,
    accordoLetto: accordiPerBlocco[i],
  }))

  // Il totale concordato resta quello: si divide fra i tratti in proporzione
  // al loro prezzo pieno e l'ultimo prende il resto, così la somma delle righe
  // fa esattamente la cifra pattuita, al centesimo.
  // Con una SCELTA (il foglio di conferma, 17/09/2026) lo sconto salvato non
  // conta più: vale quello scelto, e senza sconto si scrive null per davvero.
  let percentuale = scontoPercentuale
  let quotaPerBlocco: number[] | null = null
  if (scelta) {
    percentuale = null
    if (scelta.tipo === 'percentuale') {
      // «Tengo il 10 % di sconto» (18/09/2026): la percentuale segue le notti nuove
      if (!(scelta.percento > 0 && scelta.percento < 100)) return { ...vuoto, tratti, errore: SCONTO_DECADUTO }
      percentuale = scelta.percento
    } else if (scelta.tipo === 'per_notte') {
      quotaPerBlocco = tratti.map(t => round2((t.pienoCent - scelta.centANotte * t.notti) / 100))
      if (scelta.centANotte <= 0 || quotaPerBlocco.some((q, i) => q <= 0 || q >= pieni[i]!.pieno)) return { ...vuoto, tratti, errore: SCONTO_DECADUTO }
    } else if (scelta.tipo === 'finale') {
      const concordato = round2(scelta.totaleCent / 100)
      if (pienoTotale <= 0 || concordato <= 0 || concordato >= pienoTotale) return { ...vuoto, tratti, errore: SCONTO_DECADUTO }
      quotaPerBlocco = ripartisciConcordato(concordato, pieni.map(x => x!.pieno))
    }
  } else if (scontoConcordato !== null) {
    if (pienoTotale <= 0 || scontoConcordato >= pienoTotale) return { ...vuoto, tratti, errore: SCONTO_DECADUTO }
    quotaPerBlocco = ripartisciConcordato(scontoConcordato, pieni.map(x => x!.pieno))
  }

  const piano: PianoNotti = { aggiorna: [], crea: [], annulla: [], errore: null, tratti }
  const lineaConcordata = righe.some(r => differenzaConcordata(r) !== 0)
  let dubbio = false
  let negativo = false
  blocchi.forEach((b, i) => {
    const dati = pieni[i]!
    const origine = abbina(b, liberi)
    if (origine) liberi.splice(liberi.indexOf(origine), 1)
    const quota = quotaPerBlocco ? quotaPerBlocco[i] : null
    // il prezzo concordato a mano del tratto di prima: si porta solo se il
    // tratto resta nella stessa camera, con le stesse date e la stessa tariffa
    const differenza = origine ? differenzaConcordata(origine) : 0
    const portaConcordato = differenza !== 0 && !!origine
      && (origine.room_id ?? origine.rooms?.id) === b.cameraId
      && origine.check_in === b.check_in && origine.check_out === b.check_out
      && Math.round(dati.aNotte * 100) === Math.round((Number(origine.price_per_night) || 0) * 100)
    if ((differenza !== 0 && !portaConcordato) || (!origine && lineaConcordata)) dubbio = true
    const scontoCampi = percentuale !== null
      ? { discount_type: 'percentage', discount_value: percentuale }
      : quota !== null
        ? { discount_type: 'target_total', discount_value: quota }
        : scelta ? { discount_type: null, discount_value: null } : {}
    const conto = contoSoggiorno({
      check_in: b.check_in, check_out: b.check_out,
      price_per_night: dati.aNotte, extra_bed_total: dati.letto,
      discount_type: (scontoCampi as { discount_type?: string }).discount_type ?? null,
      discount_value: (scontoCampi as { discount_value?: number }).discount_value ?? null,
    })
    // senza scelta e senza sconti registrati il concordato resta: cambia
    // solo il supplemento del letto (dati.pieno ha già il letto nuovo)
    const concordato = !scelta && percentuale === null && quota === null && portaConcordato
      ? round2(dati.pieno + differenza / 100) : null
    if (concordato !== null && concordato < 0) negativo = true
    const campi: CampiTratto = {
      room_id: dati.camera.id,
      check_in: b.check_in,
      check_out: b.check_out,
      num_guests: b.ospiti,
      extra_bed: b.nottiLetto.length > 0,
      extra_bed_dates: b.nottiLetto,
      price_per_night: dati.aNotte,
      extra_bed_total: dati.letto,
      total_amount: concordato ?? conto.totale,
      ...scontoCampi,
      // importo e criterio vanno insieme, o il database rifiuta la riga
      // Un accordo misto resta sul proprio tratto anche temporaneamente senza
      // letto: rimettendolo non deve diventare l'accordo del tratto vicino.
      ...((accordiPerBlocco[i] && (ambiti || b.nottiLetto.length > 0)) || (listiniDiversi && b.nottiLetto.length > 0)
        ? { extra_bed_importo: accordiPerBlocco[i]?.importo ?? totaleLetto(dati.camera, b.ospiti, 1), extra_bed_criterio: accordiPerBlocco[i]?.criterio ?? 'notte' }
        : { extra_bed_importo: null, extra_bed_criterio: null }),
    }
    // Un tratto rimasto identico NON si tocca: la sua tariffa è quella che Ania
    // ha concordato, e il listino non deve riscrivergliela sopra. Ma «identico»
    // vuol dire anche negli importi: cambiando la ripartizione del letto o
    // dell'accordo la geometria resta la stessa e la riga va comunque scritta
    // (secondo controllo del 15/09/2026).
    if (origine && uguale(b, origine)
      && !scontoDaRiscrivere(origine, percentuale, quota)
      && !importiDaRiscrivere(origine, campi)) return
    if (origine) piano.aggiorna.push({ id: origine.id, campi })
    else piano.crea.push(campi)
  })
  piano.annulla = liberi.map(s => s.id)
  // un tratto concordato che sparisce porta via il suo prezzo: da confermare
  if (liberi.some(s => differenzaConcordata(s) !== 0)) dubbio = true
  piano.concordatoDubbio = dubbio
  if (!scelta && dubbio) return { ...vuoto, tratti, concordatoDubbio: true, errore: PREZZO_CONCORDATO_DA_CONFERMARE }
  if (negativo) return { ...vuoto, tratti, errore: PREZZO_CONCORDATO_NEGATIVO }
  return piano
}

/** Un tratto identico va comunque riscritto se il suo sconto è cambiato */
function scontoDaRiscrivere(origine: SegmentoNotti, percentuale: number | null, quota: number | null): boolean {
  if (percentuale !== null) return origine.discount_type !== 'percentage' || Number(origine.discount_value) !== percentuale
  if (quota !== null) return origine.discount_type !== 'target_total' || Number(origine.discount_value) !== quota
  return Boolean(origine.discount_type)
}

/** …e se sono cambiati gli importi: tariffa, letto, totale, accordo del letto.
 *  Un campo che la riga non porta proprio (undefined) non fa testo: di quello
 *  non si può dire che sia cambiato. */
function importiDaRiscrivere(origine: SegmentoNotti, campi: CampiTratto): boolean {
  const numero = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))
  const soldi = (salvato: unknown, nuovo: number | null) => salvato !== undefined && numero(salvato) !== nuovo
  const testo = (salvato: unknown, nuovo: string | null) => salvato !== undefined && (salvato ?? null) !== nuovo
  return soldi(origine.price_per_night, campi.price_per_night)
    || soldi(origine.extra_bed_total, campi.extra_bed_total)
    || soldi(origine.total_amount, campi.total_amount)
    || soldi(origine.extra_bed_importo, campi.extra_bed_importo ?? null)
    || testo(origine.extra_bed_criterio, campi.extra_bed_criterio ?? null)
}

/** Il totale pattuito diviso fra i tratti in proporzione al prezzo pieno: le
 *  quote sommano sempre alla cifra concordata, al centesimo. Il resto va al
 *  tratto più caro, che di sicuro lo regge senza superare il proprio pieno. */
export function ripartisciConcordato(concordato: number, pieni: number[]): number[] {
  const somma = pieni.reduce((s, p) => s + p, 0)
  const centesimi = Math.round(concordato * 100)
  if (somma <= 0) return pieni.map((_, i) => (i === 0 ? round2(centesimi / 100) : 0))
  const quote = pieni.map(p => Math.floor((centesimi * Math.round(p * 100)) / Math.round(somma * 100)))
  const piuCaro = pieni.reduce((max, p, i) => (p > pieni[max] ? i : max), 0)
  quote[piuCaro] += centesimi - quote.reduce((s, c) => s + c, 0)
  return quote.map(c => round2(c / 100))
}

/** Qualcosa è davvero cambiato rispetto a com'era salvato? */
export function stessaStriscia(a: NotteStriscia[], b: NotteStriscia[]): boolean {
  if (a.length !== b.length) return false
  // anche le persone: dalla scheda si cambiano di qui (17/09/2026)
  return a.every((n, i) => n.iso === b[i].iso && n.cameraId === b[i].cameraId && n.letto === b[i].letto && n.dentro === b[i].dentro && n.persone === b[i].persone)
}

// ── La striscia «Maison» dell'inserimento (28/09/2026) ─────────────────────
// 7 colonne fisse, una notte per colonna; oltre le 7 si va a capo. In ogni
// riga i segmenti: notti di fila con la stessa camera (o tutte «fuori», o
// tutte senza camera) diventano un segmento solo. Il disegno sta in
// components/StrisciaNottiCamere (StrisciaMaison).
export const NOTTI_PER_RIGA = 7
export type SegmentoMaison = { da: number; a: number; tipo: 'camera' | 'fuori' | 'senza'; camera: string | null }
/** Le notti a righe di sette, e in ogni riga i segmenti: notti di fila con la stessa camera */
export function righeMaison(notti: NotteStriscia[]): { inizio: number; notti: NotteStriscia[]; segmenti: SegmentoMaison[] }[] {
  const righe: { inizio: number; notti: NotteStriscia[]; segmenti: SegmentoMaison[] }[] = []
  for (let inizio = 0; inizio < notti.length; inizio += NOTTI_PER_RIGA) {
    const pezzo = notti.slice(inizio, inizio + NOTTI_PER_RIGA)
    const segmenti: SegmentoMaison[] = []
    pezzo.forEach((n, k) => {
      const tipo = !n.dentro ? 'fuori' as const : n.camera ? 'camera' as const : 'senza' as const
      const camera = tipo === 'camera' ? n.camera : null
      const ultimo = segmenti[segmenti.length - 1]
      if (ultimo && ultimo.tipo === tipo && ultimo.camera === camera && ultimo.a === k) ultimo.a = k + 1
      else segmenti.push({ da: k, a: k + 1, tipo, camera })
    })
    righe.push({ inizio, notti: pezzo, segmenti })
  }
  return righe
}

