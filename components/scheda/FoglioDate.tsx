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
import { MATTONE, OTTONE } from '@/components/nuova/PezziNuova'
import { TITOLO_DATE, ERRORE_DATE, dateLinea, nottiConDate, partenzaSpostandoArrivo } from '@/lib/lineeSoggiorno'
import { camereDellaNotte, type ContestoNotti, type NotteStriscia } from '@/lib/strisciaNotti'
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
  const dateBuone = Boolean(arrivo && partenza && partenza > arrivo)
  const bozza = dateBuone ? nottiConDate(notti, arrivo, partenza, contesto, scelte) : notti
  const esistenti = new Set(notti.map(n => n.iso))
  const aggiunte = bozza.filter(n => !esistenti.has(n.iso))
  const conto = dateBuone ? contoDopo(bozza) : { testo: ERRORE_DATE, guaio: true }

  return (
    <Foglio titolo={TITOLO_DATE} altezza={ALTEZZE_FOGLI.date} onChiudi={onChiudi}>
      {sottotitolo && <p data-sottotitolo-date style={{ marginTop: -6, marginBottom: 10, fontSize: 12.5, fontWeight: 600, color: OTTONE }}>{sottotitolo}</p>}
      {/* cambiando l'arrivo la partenza si sposta con le stesse notti (Ania, 29/09/2026); la partenza non tocca l'arrivo */}
      <CampoData etichetta="Arrivo" valore={arrivo} onValore={v => { setPartenza(partenzaSpostandoArrivo(arrivo, partenza, v)); setArrivo(v) }} dati="arrivo" ottone />
      <CampoData etichetta="Partenza" valore={partenza} onValore={setPartenza} min={arrivo || undefined} dati="partenza" ottone />
      {aggiunte.map(n => {
        const libere = camereDellaNotte(n.iso, contesto)
        const [, mese, giorno] = n.iso.split('-')
        return (
          <label key={n.iso} style={{ display: 'block', marginTop: 10, fontSize: 14 }}>
            Notte del {giorno}/{mese}
            {n.motivo && <span style={{ color: MATTONE }}> · {n.motivo}</span>}
            <select value={n.cameraId ?? ''} disabled={!libere.length}
              onChange={e => {
                const id = e.target.value
                setScelte(prima => ({ ...prima, [n.iso]: id }))
              }}
              style={{ display: 'block', width: '100%', marginTop: 4, padding: 10, borderRadius: 10, border: '1px solid #cabda5', background: 'white', color: 'inherit', fontSize: 16 }}>
              <option value="" disabled>{libere.length ? 'Scegli camera' : 'Nessuna camera libera'}</option>
              {libere.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )
      })}
      {/* il conto non si anticipa qui (Ania, 17/09/2026): lo dice il pop-up dopo «Fatto»; resta solo il motivo se così non si può salvare */}
      {conto && conto.guaio && <p data-conto-dopo style={{ marginTop: 14, fontSize: 13, fontWeight: 600, color: MATTONE }}>{conto.testo}</p>}
      <PiedeFoglio azione={FATTO_DATE} onAzione={() => { if (dateBuone && !(conto && conto.guaio)) onFatto(bozza) }} onAnnulla={onChiudi} dati="date" />
    </Foglio>
  )
}
