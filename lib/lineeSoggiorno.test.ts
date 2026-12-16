// ============================================================================
// LE LINEE DI UN SOGGIORNO (17/09/2026): cambio camera in fila = una linea,
// camere in parallelo = più linee; ogni linea si salva da sola, le altre
// contano come altre prenotazioni; il conto si vede prima di salvare.
// ============================================================================
import { completaNotte, erroreNuovaNotte } from './ospitiCambiaDate.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  lineeDelSoggiorno, titoloLinea, contestoLinea, contoDopoNotti, testoContoDopo, chiaveLinea,
  CONTO_INVARIATO, CONTO_CAMBIA, SPIEGAZIONE_PARALLELE, CAMERE_NON_LETTE, dateLinea, nottiConDate,
  confermaNotti, conPrezzoConcordato, RIVEDI_SCONTO, AVVISO_RIVEDI_SCONTO, DURATA_CONFERMA_NOTTI, DURATA_CONFERMA_SCONTO,
  nottiDaCuiCambiare, camereDaLi, cambiaCameraDaLi,
} from './lineeSoggiorno.ts'
import { pianoNotti, camereDellaNottePerStato, cambiaCamera, camereDellaNotte, lettoDisponibileNotte, nonDormeQui, type ContestoNotti, type CameraStriscia } from './strisciaNotti.ts'
import { LENA_ID } from './lettiAggiuntivi.ts'

const LENA: CameraStriscia = { id: LENA_ID, name: 'Lena', base_price: 80, has_extra_bed: true, extra_bed_price: 10 } as unknown as CameraStriscia
const AMBRA: CameraStriscia = { id: 'ambra', name: 'Ambra', base_price: 70, has_extra_bed: true, extra_bed_price: 10 } as unknown as CameraStriscia
const AMELIA: CameraStriscia = { id: 'amelia', name: 'Amelia', base_price: 65, has_extra_bed: false, extra_bed_price: 0 } as unknown as CameraStriscia
const camere = [LENA, AMBRA, AMELIA]

const riga = (id: string, camera: CameraStriscia, check_in: string, check_out: string, extra: Record<string, unknown> = {}) => ({
  id, room_id: camera.id, rooms: camera, check_in, check_out, status: 'confermata', num_guests: 2,
  price_per_night: camera.base_price, extra_bed: false, extra_bed_dates: [], extra_bed_total: 0,
  total_amount: (camera.base_price as number) * ((Date.parse(check_out) - Date.parse(check_in)) / 86400000),
  discount_type: null, discount_value: null, ...extra,
})

// Lei in Lena poi Ambra (cambio camera, gruppo A); la sorella in Amelia nelle stesse notti (gruppo B)
const leiLena = riga('a1', LENA, '2026-11-03', '2026-11-05', { group_id: 'A' })
const leiAmbra = riga('a2', AMBRA, '2026-11-05', '2026-11-07', { group_id: 'A' })
const sorella = riga('b1', AMELIA, '2026-11-03', '2026-11-06', { group_id: 'B', num_guests: 1 })
const annullata = riga('z', LENA, '2026-11-03', '2026-11-04', { group_id: 'A', status: 'annullata' })
const tutti = [sorella, leiLena, leiAmbra, annullata]
const contesto: ContestoNotti = { camere, altre: [], ospiti: 2 }

test('le linee: il cambio camera in fila è una linea sola, la camera in parallelo un’altra; le annullate non contano', () => {
  const linee = lineeDelSoggiorno(tutti)
  assert.deepEqual(linee.map(l => l.chiave), ['A', 'B'])          // dalla prima che arriva, poi per chiave
  assert.deepEqual(linee[0].segmenti.map(s => s.id), ['a1', 'a2'])
  assert.deepEqual(linee[1].segmenti.map(s => s.id), ['b1'])
  assert.equal(linee[0].notti.length, 4)
  assert.equal(linee[0].notti.every(n => !n.parallela), true, 'dentro una linea non ci sono notti parallele')
  assert.equal(linee[1].notti.length, 3)
  // senza gruppo la linea è la riga sola
  assert.equal(chiaveLinea({ id: 'solo', group_id: null }), 'solo')
  assert.deepEqual(lineeDelSoggiorno([riga('solo', LENA, '2026-11-03', '2026-11-05')]).map(l => l.chiave), ['solo'])
})

test('il titolo della linea dice camera e notti: «Lena → Ambra · 3 → 7 nov», «Amelia · 3 → 6 nov»', () => {
  assert.equal(titoloLinea([leiLena, leiAmbra]), 'Lena → Ambra · 3 → 7 nov')
  assert.equal(titoloLinea([sorella]), 'Amelia · 3 → 6 nov')
  assert.equal(titoloLinea([annullata]), '')
  assert.equal(lineeDelSoggiorno(tutti)[0].titolo, 'Lena → Ambra · 3 → 7 nov')
})

test('nel contesto di una linea le altre linee sono altre prenotazioni: la loro camera non è libera e i loro letti contano', () => {
  const linee = lineeDelSoggiorno(tutti)
  const ctxA = contestoLinea(linee[0], linee, contesto)
  // Amelia è della sorella il 3, 4 e 5: non compare fra le libere della linea A
  const ids = (iso: string, ctx: ContestoNotti) => camereDellaNotte(iso, ctx).map(c => c.id).sort()
  assert.deepEqual(ids('2026-11-03', ctxA), ['ambra', LENA_ID].sort())
  assert.deepEqual(ids('2026-11-06', ctxA), ['ambra', 'amelia', LENA_ID].sort())
  // dalla linea B, Lena e Ambra di lei non sono libere
  const ctxB = contestoLinea(linee[1], linee, contesto)
  assert.deepEqual(ids('2026-11-03', ctxB), ['ambra', 'amelia'])
  assert.deepEqual(ids('2026-11-05', ctxB), ['amelia', LENA_ID].sort())
  // gli ospiti sono quelli della linea, non il massimo del soggiorno
  assert.equal(ctxB.ospiti, 1)
  assert.equal(ctxA.ospiti, 2)
  // le altre prenotazioni della casa restano nel contesto
  const conAltre = contestoLinea(linee[0], linee, { ...contesto, altre: [{ room_id: 'ambra', check_in: '2026-11-06', check_out: '2026-11-08', status: 'confermata' }] })
  assert.deepEqual(ids('2026-11-06', conAltre), ['amelia', LENA_ID].sort())
})

test('i due letti di casa: se l’altra linea ne usa due, per questa non ce n’è', () => {
  const sorellaConDueLetti = { ...sorella, room_id: LENA_ID, rooms: LENA, num_guests: 4, extra_bed: true, extra_bed_dates: ['2026-11-03'] }
  const lei = riga('a1', AMBRA, '2026-11-03', '2026-11-05', { group_id: 'A', num_guests: 3 })
  const linee = lineeDelSoggiorno([lei, sorellaConDueLetti])
  const ctxA = contestoLinea(linee[0], linee, { camere, altre: [], ospiti: 4 })
  assert.equal(lettoDisponibileNotte('2026-11-03', 'ambra', ctxA), false)
  assert.equal(lettoDisponibileNotte('2026-11-04', 'ambra', ctxA), true)
})

test('il piano di una linea tocca solo i suoi tratti: la sorella resta com’è', () => {
  const linee = lineeDelSoggiorno(tutti)
  const A = linee[0]
  const ctxA = contestoLinea(A, linee, contesto)
  // il 4 novembre lei passa in Ambra: Lena si accorcia, Ambra si allunga all'indietro
  const nuove = cambiaCamera(A.notti, '2026-11-04', AMBRA, ctxA)
  const piano = pianoNotti(nuove, A.segmenti, ctxA)
  assert.equal(piano.errore, null)
  assert.deepEqual(piano.aggiorna.map(a => a.id).sort(), ['a1', 'a2'])
  assert.equal(piano.annulla.length, 0)
  assert.equal(piano.crea.length, 0)
  assert.equal(piano.aggiorna.some(a => a.id === 'b1'), false, 'il piano ha toccato la linea della sorella')
  // il conto prima e dopo: Lena 1 notte (80) + Ambra 3 notti (210) + Amelia 195
  const conto = contoDopoNotti(piano, A, tutti)!
  assert.equal(conto.primaCent, 16000 + 14000 + 19500)
  assert.equal(conto.dopoCent, 8000 + 21000 + 19500)
  assert.equal(testoContoDopo(conto), CONTO_CAMBIA(49500, 48500))
  assert.equal(testoContoDopo(conto), 'Conto: 495 € → 485 €')
})

test('il conto prima di salvare: invariato se non cambia niente, annullato non più dovuto, tratto nuovo contato', () => {
  const linee = lineeDelSoggiorno(tutti)
  const A = linee[0]
  const ctxA = contestoLinea(A, linee, contesto)
  const uguale = pianoNotti(A.notti, A.segmenti, ctxA)
  assert.equal(testoContoDopo(contoDopoNotti(uguale, A, tutti)!), CONTO_INVARIATO(49500))
  // l'ultima notte non dorme qui: Ambra si accorcia a una notte
  const senzaUltima = nonDormeQui(A.notti, '2026-11-06')
  const piano = pianoNotti(senzaUltima, A.segmenti, ctxA)
  assert.equal(contoDopoNotti(piano, A, tutti)!.dopoCent, 16000 + 7000 + 19500)
  // tutte le notti di Ambra via: a2 si annulla e non conta più
  const senzaAmbra = nonDormeQui(nonDormeQui(A.notti, '2026-11-05'), '2026-11-06')
  const piano2 = pianoNotti(senzaAmbra, A.segmenti, ctxA)
  assert.deepEqual(piano2.annulla, ['a2'])
  assert.equal(contoDopoNotti(piano2, A, tutti)!.dopoCent, 16000 + 19500)
  // con un errore nel piano niente conto
  assert.equal(contoDopoNotti({ aggiorna: [], crea: [], annulla: [], errore: 'x', tratti: [] }, A, tutti), null)
})

test('le frasi sotto le strisce', () => {
  assert.equal(SPIEGAZIONE_PARALLELE, 'Ogni camera o periodo si cambia dalla sua striscia.')
  assert.equal(/scheda completa|Vedi tutto/.test(CAMERE_NON_LETTE), false, 'rimanda ancora alla scheda vecchia')
})

// ── «Cambia date» (17/09/2026) ──────────────────────────────────────────────
test('le date della linea, e le notti con date nuove: si accorcia, si allunga copiando la notte vicina', () => {
  const linee = lineeDelSoggiorno(tutti)
  const A = linee[0]
  const ctxA = contestoLinea(A, linee, contesto)
  assert.deepEqual(dateLinea(A.notti), { arrivo: '2026-11-03', partenza: '2026-11-07' })
  // si accorcia: via l'ultima notte
  const corte = nottiConDate(A.notti, '2026-11-03', '2026-11-06', ctxA)
  assert.deepEqual(corte.map(n => n.iso), ['2026-11-03', '2026-11-04', '2026-11-05'])
  // si allunga in coda: la notte nuova prende la camera dell'ultima (Ambra) se è libera
  const lunghe = nottiConDate(A.notti, '2026-11-03', '2026-11-08', ctxA)
  assert.deepEqual(lunghe.map(n => [n.iso, n.camera, n.persone, n.letto]).slice(-2), [['2026-11-06', 'Ambra', 2, false], ['2026-11-07', 'Ambra', 2, false]])
  // si allunga in testa: la notte nuova prende la camera della prima (Lena)
  const prima = nottiConDate(A.notti, '2026-11-02', '2026-11-07', ctxA)
  assert.deepEqual([prima[0].iso, prima[0].camera], ['2026-11-02', 'Lena'])
  // il piano salva tutto: il tratto di Ambra si allunga, la sorella non si tocca
  const piano = pianoNotti(lunghe, A.segmenti, ctxA)
  assert.equal(piano.errore, null)
  assert.deepEqual(piano.aggiorna.map(a => [a.id, a.campi.check_out]), [['a2', '2026-11-08']])
  assert.equal(contoDopoNotti(piano, A, tutti)!.dopoCent, 16000 + 21000 + 19500)
  // date sbagliate: le notti restano quelle
  assert.equal(nottiConDate(A.notti, '2026-11-07', '2026-11-03', ctxA), A.notti)
})

test('allungando su una notte in cui la camera è presa, la notte resta senza camera e il piano lo dice', () => {
  const linee = lineeDelSoggiorno(tutti)
  const B = linee[1]     // la sorella in Amelia 3–6
  const ctxB = contestoLinea(B, linee, { camere, altre: [{ room_id: 'amelia', check_in: '2026-11-06', check_out: '2026-11-08', status: 'confermata' }], ospiti: 1 })
  const lunghe = nottiConDate(B.notti, '2026-11-03', '2026-11-07', ctxB)
  const nuova = lunghe[lunghe.length - 1]
  assert.deepEqual([nuova.iso, nuova.cameraId, nuova.motivo], ['2026-11-06', null, 'Amelia è occupata'])
  assert.notEqual(pianoNotti(lunghe, B.segmenti, ctxB).errore, null)
})

test('due tratti dello stesso gruppo che si sovrappongono (prenotazioni vecchie) sono due linee: «A» e «A#2»', () => {
  // Ambra e Allegra nelle stesse notti, stesso group_id, come Alessandro Pagano in produzione (17/09/2026)
  const ambra = riga('p1', AMBRA, '2027-01-14', '2027-01-16', { group_id: 'G' })
  const allegra = riga('p2', { id: 'allegra', name: 'Allegra', base_price: 80, has_extra_bed: true, extra_bed_price: 10 } as unknown as CameraStriscia, '2027-01-14', '2027-01-16', { group_id: 'G' })
  const linee = lineeDelSoggiorno([ambra, allegra])
  assert.deepEqual(linee.map(l => [l.chiave, l.segmenti.map(s => s.id)]), [['G', ['p1']], ['G#2', ['p2']]])
  assert.equal(linee[0].notti.every(n => !n.parallela && n.cameraId === 'ambra'), true)
  assert.deepEqual(linee.map(l => l.titolo), ['Ambra · 14 → 16 gen', 'Allegra · 14 → 16 gen'])
  // dal contesto della prima, Allegra è presa; il conto dopo un piano vuoto resta lo stesso
  const ctx = contestoLinea(linee[0], linee, { camere: [...camere, allegra.rooms], altre: [], ospiti: 2 })
  assert.equal(camereDellaNotte('2027-01-14', ctx).some(c => c.id === 'allegra'), false)
  const piano = pianoNotti(linee[0].notti, linee[0].segmenti, ctx)
  assert.equal(piano.errore, null)
  assert.deepEqual(contoDopoNotti(piano, linee[0], [ambra, allegra]), { primaCent: 30000, dopoCent: 30000 })
  // in fila (uno finisce dove comincia l'altro) restano una linea sola
  const inFila = lineeDelSoggiorno([leiLena, leiAmbra])
  assert.deepEqual(inFila.map(l => l.chiave), ['A'])
})

// ── Il pop-up dopo aver salvato le notti (Ania, 17/09/2026) ────────────────
test('dopo «Fatto»: il conto com’è adesso e quante notti; col prezzo finale concordato e notti diverse, «rivedi lo sconto» e un avviso che resta', () => {
  const normale = confermaNotti({ totaleCent: 17000, nottiPrima: 1, nottiDopo: 2, concordato: false })
  assert.deepEqual(normale.righe, { prima: 'Notti aggiornate', seconda: 'Conto: 170 € · 2 notti' })
  assert.equal(normale.avviso, null)
  assert.equal(normale.durata, DURATA_CONFERMA_NOTTI)
  // prezzo finale concordato: il conto resta 170 anche con una notte in più → si dice
  const concordato = confermaNotti({ totaleCent: 17000, nottiPrima: 1, nottiDopo: 2, concordato: true })
  assert.deepEqual(concordato.righe, { prima: 'Notti aggiornate', seconda: 'Conto rimasto a 170 €! Hai inserito lo sconto del Prezzo Finale' })
  assert.equal(concordato.righe.seconda, RIVEDI_SCONTO(17000))
  assert.equal(concordato.avviso, AVVISO_RIVEDI_SCONTO(17000))
  assert.equal(concordato.durata, DURATA_CONFERMA_SCONTO)
  // stesse notti (solo cambio camera): niente da rivedere
  const stesse = confermaNotti({ totaleCent: 17000, nottiPrima: 2, nottiDopo: 2, concordato: true })
  assert.equal(stesse.righe.seconda, 'Conto: 170 € · 2 notti')
  assert.equal(stesse.avviso, null)
  assert.equal(conPrezzoConcordato([{ discount_type: null }, { discount_type: 'target_total' }]), true)
  assert.equal(conPrezzoConcordato([{ discount_type: 'percentage' }]), false)
})

// ── «Cambio camera» da una notte in poi (Ania, 17/09/2026) ─────────────────
test('cambio camera da una notte in poi: le camere libere in tutte quelle notti, e tutte le notti da lì passano nella nuova', () => {
  const linee = lineeDelSoggiorno(tutti)
  const A = linee[0]                       // lei: Lena 3–5, Ambra 5–7; la sorella in Amelia 3–6
  const ctxA = contestoLinea(A, linee, contesto)
  assert.deepEqual(nottiDaCuiCambiare(A.notti).map(n => n.iso), ['2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'])
  // dal 5: Amelia è della sorella fino al 6 → resta libera solo Lena (Ambra è già la camera di quelle notti)
  assert.deepEqual(camereDaLi(A.notti, '2026-11-05', ctxA).map(c => c.name), ['Lena'])
  // dal 6: Amelia è libera (la sorella parte il 6), Lena pure
  assert.deepEqual(camereDaLi(A.notti, '2026-11-06', ctxA).map(c => c.name).sort(), ['Amelia', 'Lena'])
  // dal 4 in Ambra: 4, 5 e 6 in Ambra; il 3 resta Lena
  const nuove = cambiaCameraDaLi(A.notti, '2026-11-04', AMBRA, ctxA)
  assert.deepEqual(nuove.map(n => n.camera), ['Lena', 'Ambra', 'Ambra', 'Ambra'])
  const piano = pianoNotti(nuove, A.segmenti, ctxA)
  assert.equal(piano.errore, null)
  assert.equal(contoDopoNotti(piano, A, tutti)!.dopoCent, 8000 + 21000 + 19500)
  // senza notti niente camere
  assert.deepEqual(camereDaLi(A.notti, '2026-12-01', ctxA), [])
})

// ── Cambiando l'arrivo la partenza si sposta con le stesse notti (Ania, 29/09/2026) ──
import { partenzaSpostandoArrivo } from './lineeSoggiorno.ts'
import { readFileSync as leggiFile } from 'node:fs'

test('cambiando l’ARRIVO la partenza tiene le notti di prima; senza partenza, il giorno dopo', () => {
  assert.equal(partenzaSpostandoArrivo('2026-10-20', '2026-10-21', '2026-10-25'), '2026-10-26')   // 1 notte
  assert.equal(partenzaSpostandoArrivo('2026-10-20', '2026-10-23', '2026-10-25'), '2026-10-28')   // 3 notti
  assert.equal(partenzaSpostandoArrivo('2026-10-20', '2026-10-23', '2026-10-15'), '2026-10-18')   // anche indietro
  assert.equal(partenzaSpostandoArrivo('2026-10-30', '2026-11-02', '2026-12-30'), '2027-01-02')   // a cavallo d'anno
  assert.equal(partenzaSpostandoArrivo('', '', '2026-10-25'), '2026-10-26')                       // nessuna partenza prima
  assert.equal(partenzaSpostandoArrivo('2026-10-20', '', '2026-10-25'), '2026-10-26')
  assert.equal(partenzaSpostandoArrivo('', '2026-10-30', '2026-10-25'), '2026-10-30')             // partenza senza arrivo: resta se viene dopo
  assert.equal(partenzaSpostandoArrivo('', '2026-10-22', '2026-10-25'), '2026-10-26')
  assert.equal(partenzaSpostandoArrivo('2026-10-20', '2026-10-23', ''), '2026-10-23')             // arrivo cancellato: la partenza resta
})

test('i due punti che cambiano le date lo usano solo per l’ARRIVO, per ogni linea', () => {
  const leggi = (f: string) => leggiFile(new URL(`../${f}`, import.meta.url), 'utf8')
  const foglio = leggi('components/scheda/FoglioDate.tsx')
  assert.match(foglio, /etichetta="Arrivo" valore=\{arrivo\} onValore=\{v => \{ setPartenza\(partenzaSpostandoArrivo\(arrivo, partenza, v\)\); setArrivo\(v\) \}\}/)
  assert.match(foglio, /etichetta="Partenza" valore=\{partenza\} onValore=\{setPartenza\}/)   // la partenza non tocca l'arrivo
  const nuova = leggi('app/nuova-prenotazione/page.tsx')
  assert.match(nuova, /const partenza = pezzo\.partenza \?\? \(pezzo\.arrivo !== undefined \? partenzaSpostandoArrivo\(d\.arrivo, d\.partenza, pezzo\.arrivo\) : d\.partenza\)/)
  assert.match(nuova, /const arrivo = pezzo\.arrivo \?\? d\.arrivo/)
  assert.match(nuova, /onArrivo=\{v => cambiaLinea\(linea\.gruppo, \{ arrivo: v \}\)\}/)
  assert.match(nuova, /onPartenza=\{v => cambiaLinea\(linea\.gruppo, \{ partenza: v \}\)\}/)
})

test('Cambia date: Ambra 14–17, tripla solo il 17, ritorno automatico in Ambra dal 18', () => {
  const [linea] = lineeDelSoggiorno([riga('a', AMBRA, '2026-12-14', '2026-12-17')])
  const tripla = { ...LENA, name: 'Tripla' }
  const ctx = { camere: [AMBRA, tripla], ospiti: 2, altre: [riga('b', AMBRA, '2026-12-17', '2026-12-18')] }
  const estendi = (id: string) => nottiConDate(linea.notti, '2026-12-14', '2026-12-20', ctx,
    { '2026-12-14': tripla.id, '2026-12-17': id })
  assert.equal(estendi(AMBRA.id)[3].cameraId, null)
  const nuove = estendi(tripla.id)
  assert.deepEqual(nuove.slice(0, 3), linea.notti)
  assert.deepEqual(nuove.slice(3).map(n => n.camera), ['Tripla', 'Ambra', 'Ambra'])
  assert.equal(pianoNotti(nuove, linea.segmenti, ctx).errore, null)
})

test('Cambia date: tutte le camere attive, occupazione limitata alla notte scelta', () => {
  const ctx = { camere: [...camere, { ...AMELIA, id: 'chiusa', active: false }], ospiti: 2,
    altre: [riga('b', AMBRA, '2026-12-17', '2026-12-18')] }
  const notte = camereDellaNottePerStato('2026-12-17', ctx)
  assert.deepEqual(notte.libere.map(c => c.name), ['Amelia', 'Lena'])
  assert.deepEqual(notte.occupate.map(c => c.name), ['Ambra'])
  assert.deepEqual(camereDellaNottePerStato('2026-12-18', ctx).libere.map(c => c.name), ['Amelia', 'Ambra', 'Lena'])
})

test('Cambia date: solo il 17 in Lena cambia ospiti, letti condivisi, prezzo e campi da salvare', () => {
  const [linea] = lineeDelSoggiorno([riga('a', AMBRA, '2026-12-14', '2026-12-17')])
  const lena = { ...LENA, double_price: 90 }
  const iso = '2026-12-17'
  const ctx = { camere: [AMBRA, lena], ospiti: 2, altre: [riga('b', AMBRA, iso, '2026-12-18')] }
  const base = nottiConDate(linea.notti, '2026-12-14', '2026-12-19', ctx, { [iso]: lena.id })
  for (const [persone, prezzo] of [[2, 80], [3, 90], [4, 100]]) {
    const nuove = base.map(n => n.iso === iso ? completaNotte(n, { persone, lettoManuale: false }, ctx) : n)
    assert.equal(erroreNuovaNotte(nuove[3], ctx), null)
    const piano = pianoNotti(nuove, linea.segmenti, ctx)
    assert.equal(piano.errore, null)
    const r = piano.crea.find(c => c.room_id === lena.id)!
    assert.deepEqual([r.num_guests, r.extra_bed_dates, r.total_amount], [persone, persone > 2 ? [iso] : [], prezzo])
    assert.deepEqual(nuove.slice(0, 3), linea.notti)
    assert.deepEqual(nuove[4], base[4])
    assert.equal(piano.crea.find(c => c.room_id === AMBRA.id)?.total_amount, 70)
  }
  const unLetto = { ...ctx, altre: [riga('b', AMBRA, iso, '2026-12-18', { extra_bed: true, extra_bed_dates: [iso] })] }
  const notte = (persone: number) => completaNotte(base[3], { persone, lettoManuale: false }, unLetto)
  assert.equal(notte(3).letto, true)
  assert.match(erroreNuovaNotte(notte(4), unLetto)!, /Letti insufficienti/)
  const pieni = { ...unLetto, altre: [...unLetto.altre, riga('c', AMELIA, iso, '2026-12-18', { extra_bed: true, extra_bed_dates: [iso] })] }
  assert.equal(completaNotte(base[3], { persone: 2, lettoManuale: true }, pieni).letto, false)
  const amelia = { ...AMELIA, has_extra_bed: true }
  const ctx2 = { ...ctx, camere: [amelia] }
  const seconda = completaNotte({ ...base[3], cameraId: amelia.id, camera: amelia.name }, undefined, ctx2)
  assert.equal(seconda.letto, true)
  assert.match(erroreNuovaNotte({ ...seconda, persone: 3 }, ctx2)!, /non basta/)
})

test('Cambia date: quattro solo in Lena, anche cambiando camera, con entrambi i letti liberi', () => {
  const iso = '2026-12-17'
  const camere = [
    { ...AMELIA, has_extra_bed: true, base_price: 70, extra_bed_price: 5 },
    { ...AMBRA, name: 'Allegra', id: 'allegra', base_price: 80 },
    { ...AMBRA, base_price: 80 },
    { ...LENA, double_price: 90 },
  ]
  const ctx = { camere, ospiti: 2, altre: [] }
  const [linea] = lineeDelSoggiorno([riga('a', camere[3], '2026-12-14', iso)])
  const stato = camereDellaNottePerStato(iso, ctx, 4)
  assert.deepEqual(stato.libere.map(c => c.name), ['Lena'])
  assert.deepEqual(stato.escluse.map(c => c.name), ['Amelia', 'Allegra', 'Ambra'])
  assert.equal(camereDellaNottePerStato(iso, ctx, 5).libere.length, 0)
  for (const c of camere) {
    const n = nottiConDate(linea.notti, '2026-12-14', '2026-12-18', ctx, { [iso]: c.id })[3]
    const dopo = completaNotte(n, { persone: 4, lettoManuale: false }, ctx)
    assert.equal(dopo.persone, 4, 'nessuna riduzione silenziosa')
    assert.equal(erroreNuovaNotte(dopo, ctx) === null, c.name === 'Lena')
  }
  for (const status of ['confermata', 'completata', 'annullata', 'in attesa']) {
    const altra = riga('altra', camere[0], iso, '2026-12-18', { status, extra_bed: true, extra_bed_dates: [iso] })
    const occupato = { ...ctx, altre: [altra] }
    assert.equal(camereDellaNottePerStato(iso, occupato, 4).libere.length, ['confermata', 'completata'].includes(status) ? 0 : 1)
    assert.equal(camereDellaNottePerStato('2026-12-18', occupato, 4).libere.length, 1)
  }
  const senza = { ...ctx, camere: camere.map(c => ({ ...c, has_extra_bed: false })) }
  assert.equal(camereDellaNottePerStato(iso, senza, 4).libere.length, 0)
})

test('Cambia date: piano e prezzo di ogni camera al crescere degli ospiti, listino sintetico', () => {
  const iso = '2026-12-17'
  const casi: [CameraStriscia, number[]][] = [
    [{ ...AMELIA, has_extra_bed: true, base_price: 70, extra_bed_price: 5 }, [70, 75]],
    [{ ...AMBRA, name: 'Allegra', id: 'allegra', base_price: 80 }, [80, 80, 90]],
    [{ ...AMBRA, base_price: 80 }, [80, 80, 90]],
    [{ ...LENA, double_price: 90 }, [80, 80, 90, 100]],
  ]
  for (const [c, prezzi] of casi) {
    const prima = c.name === 'Lena' ? AMBRA : LENA
    const [linea] = lineeDelSoggiorno([riga('a', prima, '2026-12-14', iso)])
    const ctx = { camere: [prima, c], ospiti: 2, altre: [] }
    const base = nottiConDate(linea.notti, '2026-12-14', '2026-12-18', ctx, { [iso]: c.id })
    for (const [i, prezzo] of prezzi.entries()) {
      const n = completaNotte(base[3], { persone: i + 1, lettoManuale: false }, ctx)
      assert.equal(erroreNuovaNotte(n, ctx), null)
      const piano = pianoNotti([...linea.notti, n], linea.segmenti, ctx)
      assert.equal(piano.errore, null)
      assert.equal(piano.crea[0].total_amount, prezzo, c.name + ' in ' + (i + 1))
      assert.equal(piano.crea[0].num_guests, i + 1)
    }
  }
})

test('Cambia date: Amelia a 5 € per notte anche con impostazione 10 e supplemento precedente 10', () => {
  const amelia = { ...AMELIA, has_extra_bed: true, base_price: 70, extra_bed_price: 10 }
  const ctx = { camere: [{ ...AMBRA, base_price: 80 }, amelia], altre: [], ospiti: 2 }
  for (const prima of ctx.camere) {
    const iniziale = riga('a', prima, '2026-12-16', '2026-12-17', {
      num_guests: prima.name === 'Amelia' ? 2 : 3, extra_bed: true, extra_bed_dates: ['2026-12-16'],
      extra_bed_importo: 10, extra_bed_criterio: 'notte', extra_bed_total: 10, total_amount: Number(prima.base_price) + 10,
    })
    const [linea] = lineeDelSoggiorno([iniziale])
    const estese = nottiConDate(linea.notti, '2026-12-16', '2026-12-19', ctx,
      { '2026-12-17': amelia.id, '2026-12-18': amelia.id })
    const nuove = estese.map((n, i) => i ? completaNotte(n, { persone: 2, lettoManuale: false }, ctx) : n)
    const piano = pianoNotti(nuove, linea.segmenti, ctx)
    assert.equal(piano.errore, null)
    assert.deepEqual(piano.aggiorna, [])
    assert.deepEqual(piano.annulla, [])
    assert.equal(piano.crea.length, 1)
    const [r] = piano.crea
    assert.deepEqual([r.room_id, r.extra_bed_importo, r.extra_bed_criterio, r.extra_bed_total, r.total_amount],
      [amelia.id, 5, 'notte', 10, 150])
    assert.deepEqual(r.extra_bed_dates, ['2026-12-17', '2026-12-18'])
    assert.equal(piano.tratti[1].accordoLetto?.importo, 5)
    assert.equal(contoDopoNotti(piano, linea, [iniziale])?.dopoCent, (iniziale.total_amount + 150) * 100)
  }
})

test('Cambia date: i 5 € nuovi di Amelia non riscrivono un accordo già salvato, anche dopo la rilettura', () => {
  const amelia = { ...AMELIA, has_extra_bed: true, base_price: 70, extra_bed_price: 10 }
  const ctx = { camere: [amelia], altre: [], ospiti: 2 }
  for (const criterio of ['totale', 'ogni4', 'notte']) {
    const originale = riga('a', amelia, '2026-12-15', '2026-12-17', {
      extra_bed: true, extra_bed_dates: ['2026-12-15', '2026-12-16'],
      extra_bed_importo: criterio === 'notte' ? 6 : 12, extra_bed_criterio: criterio, extra_bed_total: 12, total_amount: 152,
    })
    const [linea] = lineeDelSoggiorno([originale])
    const estese = nottiConDate(linea.notti, '2026-12-15', '2026-12-18', ctx)
    const nuove = [...linea.notti, completaNotte(estese[2], undefined, ctx)]
    const piano = pianoNotti(nuove, linea.segmenti, ctx)
    assert.equal(piano.errore, null)
    assert.deepEqual(piano.aggiorna, [])
    assert.deepEqual(piano.annulla, [])
    assert.equal(piano.crea[0].total_amount, 75)
    assert.equal(contoDopoNotti(piano, linea, [originale])?.dopoCent, 22700)
    const [riletta] = lineeDelSoggiorno([{ ...originale, group_id: 'g' }, {
      ...piano.crea[0], id: 'b', group_id: 'g', rooms: amelia, status: 'confermata',
    }])
    const dopo = pianoNotti(riletta.notti, riletta.segmenti, ctx)
    assert.equal(dopo.errore, null)
    assert.deepEqual(dopo.tratti.map(t => t.pienoCent), [15200, 7500])
    assert.deepEqual(dopo.aggiorna, [])
  }
})
