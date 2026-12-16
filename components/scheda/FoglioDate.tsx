'use client'
// ============================================================================
// «CAMBIA DATE» (17/09/2026): il foglio della scheda nuova per l'arrivo e la
// partenza di una linea (una camera, o il cambio camera in fila). Le notti
// nuove prendono camera, persone e letto della notte più vicina
// (lib/lineeSoggiorno.nottiConDate); sotto si vede l'effetto sul conto, o
// perché così non si può salvare (una notte senza camera libera). «Fatto»
// passa le notti a chi salva, con la funzione della 0053 come dalla striscia.
// ============================================================================
import { useState } from 'react'
import Foglio, { PiedeFoglio } from './Foglio'
import CampoData from '@/components/nuova/CampoData'
import StrisciaNottiCamere from '@/components/StrisciaNottiCamere'
import { FilaPastiglie, Pastiglia, MATTONE, OTTONE } from '@/components/nuova/PezziNuova'
import { TITOLO_DATE, ERRORE_DATE, dateLinea, nottiConDate, partenzaSpostandoArrivo } from '@/lib/lineeSoggiorno'
import { ordinaCamere } from '@/lib/disponibilita'
import { capienzaCamera } from '@/lib/tariffe'
import { ospitiPossibiliNotte, prezzoLettoInParole } from '@/lib/nuovaPrenotazione'
import { completaNotte, erroreNuovaNotte, lettoLiberoPer, type DettagliNotte } from '@/lib/ospitiCambiaDate'
import { cambiaLetto, cambiaOspitiConLettoAuto, lettoObbligatorio, lettoAutomaticoDellaNotte, titoloNotte, camereDellaNottePerStato, type ContestoNotti, type NotteStriscia } from '@/lib/strisciaNotti'
import { ALTEZZE_FOGLI } from '@/lib/altezzeFogli'

export const FATTO_DATE = 'Salva'   // (Ania, 17/09/2026: «Salva», non «Fatto»)

export default function FoglioDate({ notti, contesto, sottotitolo, contoDopo, onFatto, onChiudi }: {
  notti: NotteStriscia[]
  contesto: ContestoNotti
  /** quale linea («Lena → Ambra · 3 → 7 nov») quando le linee sono più d'una */
  sottotitolo?: string
  /** l'effetto sul conto delle notti nuove, o il motivo per cui così non si salva */
  contoDopo: (bozza: NotteStriscia[]) => { testo: string; guaio: boolean } | null
  onFatto: (notti: NotteStriscia[]) => void
  onChiudi: () => void
}) {
  const adesso = dateLinea(notti)
  const [arrivo, setArrivo] = useState(adesso?.arrivo ?? '')
  const [partenza, setPartenza] = useState(adesso?.partenza ?? '')
  const [scelte, setScelte] = useState<Record<string, string>>({})
  const [scelta, setScelta] = useState<string | null>(null)
  const [dettagli, setDettagli] = useState<Record<string, DettagliNotte>>({})
  const dateBuone = Boolean(arrivo && partenza && partenza > arrivo)
  const base = dateBuone ? nottiConDate(notti, arrivo, partenza, contesto, scelte) : notti
  const esistenti = new Set(notti.map(n => n.iso))
  const bozza = base.map(n => esistenti.has(n.iso) ? n : completaNotte(n, dettagli[n.iso], contesto))
  const aggiunte = bozza.filter(n => !esistenti.has(n.iso))
  const attiva = aggiunte.find(n => n.iso === scelta)
  const disponibilita = attiva ? camereDellaNottePerStato(attiva.iso, contesto, attiva.persone) : null
  const camera = contesto.camere.find(c => c.id === attiva?.cameraId)
  const errore = aggiunte.map(n => erroreNuovaNotte(n, contesto)).find(Boolean)
  const conto = errore ? { testo: errore, guaio: true } : dateBuone ? contoDopo(bozza) : { testo: ERRORE_DATE, guaio: true }

  return (
    <Foglio titolo={TITOLO_DATE} altezza={ALTEZZE_FOGLI.date} onChiudi={onChiudi}>
      {sottotitolo && <p data-sottotitolo-date style={{ marginTop: -6, marginBottom: 10, fontSize: 12.5, fontWeight: 600, color: OTTONE }}>{sottotitolo}</p>}
      {/* cambiando l'arrivo la partenza si sposta con le stesse notti (Ania, 29/09/2026); la partenza non tocca l'arrivo */}
      <CampoData etichetta="Arrivo" valore={arrivo} onValore={v => { setPartenza(partenzaSpostandoArrivo(arrivo, partenza, v)); setArrivo(v) }} dati="arrivo" ottone />
      <CampoData etichetta="Partenza" valore={partenza} onValore={setPartenza} min={arrivo || undefined} dati="partenza" ottone />
      {dateBuone && (
        <div style={{ marginTop: 16 }}>
          <StrisciaNottiCamere notti={bozza} nottiFisse={esistenti} ospitiAttesi={contesto.ospiti}
            spiegazione={false} scelta={attiva?.iso}
            onNotte={n => setScelta(prima => prima === n.iso ? null : n.iso)} />
          {attiva && disponibilita ? (
            <div className="text-center" style={{ marginTop: 12 }}>
              <p style={{ fontSize: 13, marginBottom: 8 }}>
                {titoloNotte(attiva.iso)} · {disponibilita.libere.length ? 'Scegli camera' : 'Nessuna camera adatta'}
              </p>
              <FilaPastiglie centrata>
                {ordinaCamere([...disponibilita.libere, ...disponibilita.occupate, ...disponibilita.escluse]).map(c => {
                  const libera = disponibilita.libere.includes(c)
                  const sceltaQui = libera && attiva.cameraId === c.id
                  const stato = sceltaQui ? 'Scelta' : libera ? 'Libera' : disponibilita.occupate.includes(c) ? 'Occupata' : capienzaCamera(c) < attiva.persone ? `Max ${capienzaCamera(c)}` : 'Letti esauriti'
                  return (
                    <Pastiglia key={c.id} dati={`notte-camera-${c.name}`} acceso={sceltaQui} spenta={!libera}
                      onClick={libera ? () => setScelte(prima => ({ ...prima, [attiva.iso]: c.id })) : undefined}>
                      <span style={{ display: 'block', fontWeight: 600 }}>{c.name}</span>
                      <span style={{ display: 'block', fontSize: 11, color: sceltaQui ? 'inherit' : libera ? '#226042' : '#796F63' }}>{stato}</span>
                    </Pastiglia>
                  )
                })}
              </FilaPastiglie>
              {attiva.persone === 4 && <p className="np-hint c">Quattro ospiti solo in Lena, con entrambi i letti disponibili.</p>}
              {!camera && (
                <div className="np-row">
                  <span className="np-pm piccolo">
                    <span className="np-lab">Ospiti</span>
                    <button type="button" disabled={attiva.persone <= 1} aria-label="Un ospite in meno"
                      onClick={() => setDettagli(prev => ({ ...prev, [attiva.iso]: { persone: attiva.persone - 1, lettoManuale: false } }))}>−</button>
                    <b>{attiva.persone}</b>
                    <button type="button" disabled={attiva.persone >= Math.max(0, ...contesto.camere.filter(c => c.active !== false).map(capienzaCamera))} aria-label="Un ospite in più"
                      onClick={() => setDettagli(prev => ({ ...prev, [attiva.iso]: { persone: attiva.persone + 1, lettoManuale: false } }))}>+</button>
                  </span>
                </div>
              )}
              {camera && (() => {
                const { iso, persone, letto } = attiva
                const valori = ospitiPossibiliNotte(camera, capienzaCamera(camera))
                const libero = lettoLiberoPer(attiva, persone, contesto)
                const obbligatorio = lettoObbligatorio(camera, persone)
                const mancaLetto = valori.includes(persone + 1) && lettoObbligatorio(camera, persone + 1)
                  && !lettoLiberoPer(attiva, persone + 1, contesto)
                const registra = (n: NotteStriscia, auto: boolean) => setDettagli(prev => ({
                  ...prev, [iso]: { persone: n.persone, lettoManuale: n.letto && !auto },
                }))
                const cambia = (quanti: number) => {
                  const auto = dettagli[iso] ? letto && !dettagli[iso].lettoManuale : lettoAutomaticoDellaNotte(bozza, iso, contesto)
                  const esito = cambiaOspitiConLettoAuto([attiva], iso, quanti, contesto, auto)
                  registra(esito.notti[0], esito.lettoAuto)
                }
                const impostaLetto = (si: boolean) => {
                  if (si !== letto) registra(cambiaLetto([attiva], iso, si, contesto, { ospitiAParte: true })[0], false)
                }
                return (
                  <>
                    <div className="np-row">
                      <span className="np-pm piccolo">
                        <span className="np-lab">Ospiti</span>
                        <button type="button" data-notte-ospiti-giu disabled={persone <= 1} aria-label="Un ospite in meno"
                          onClick={() => cambia(Math.min(persone - 1, capienzaCamera(camera)))}>−</button>
                        <b data-notte-ospiti>{persone}</b>
                        <button type="button" data-notte-ospiti-su disabled={!valori.includes(persone + 1) || mancaLetto}
                          aria-label="Un ospite in più" onClick={() => cambia(persone + 1)}>+</button>
                      </span>
                      {camera.has_extra_bed && (
                        <span className="np-row-letto">
                          <span className="np-lab">Letto in più</span>
                          <Pastiglia dati="notte-letto-no" acceso={!letto} spenta={obbligatorio} onClick={() => impostaLetto(false)}>No</Pastiglia>
                          <Pastiglia dati="notte-letto-si" acceso={letto} spenta={!libero} onClick={() => impostaLetto(true)}>
                            Sì · {prezzoLettoInParole(camera, persone)}
                          </Pastiglia>
                        </span>
                      )}
                    </div>
                    {obbligatorio && letto && <p className="np-hint c">Per togliere il letto, riduci prima gli ospiti.</p>}
                    {camera.has_extra_bed && (!libero || mancaLetto) && <p className="np-hint c">Non ci sono altri letti disponibili per questa notte.</p>}
                  </>
                )
              })()}
            </div>
          ) : aggiunte.length > 0 && (
            <p className="text-center" style={{ marginTop: 10, fontSize: 13 }}>Tocca una notte aggiunta per scegliere la camera.</p>
          )}
        </div>
      )}
      {/* il conto non si anticipa qui (Ania, 17/09/2026): lo dice il pop-up dopo «Fatto»; resta solo il motivo se così non si può salvare */}
      {conto && conto.guaio && <p data-conto-dopo style={{ marginTop: 14, fontSize: 13, fontWeight: 600, color: MATTONE }}>{conto.testo}</p>}
      <PiedeFoglio azione={FATTO_DATE} onAzione={() => { if (dateBuone && !(conto && conto.guaio)) onFatto(bozza) }} onAnnulla={onChiudi} dati="date" />
    </Foglio>
  )
}
