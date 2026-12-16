import { lettoAggiuntivoANotte } from './tariffe.ts'
import { camereDellaNottePerStato, lettoDisponibileNotte, lettoObbligatorio, avvisoCapienza, titoloNotte, type ContestoNotti, type NotteStriscia } from './strisciaNotti.ts'

export type DettagliNotte = { persone: number; lettoManuale: boolean }

export function lettoLiberoPer(n: NotteStriscia, persone: number, ctx: ContestoNotti) {
  // La verifica per nome copre anche Lena a quattro con un ID diverso da quello storico.
  return camereDellaNottePerStato(n.iso, ctx, persone).libere.some(c => c.id === n.cameraId)
    && lettoDisponibileNotte(n.iso, n.cameraId, { ...ctx, ospiti: persone })
}

// Un cambio di camera conserva gli ospiti, senza ridurli in silenzio.
// Un letto necessario torna libero quando si scende alla capienza base.
export function completaNotte(n: NotteStriscia, dettagli: DettagliNotte | undefined, ctx: ContestoNotti) {
  const camera = ctx.camere.find(c => c.id === n.cameraId)
  const persone = dettagli?.persone ?? n.persone
  if (!camera) return { ...n, persone }
  const manuale = dettagli?.lettoManuale ?? (n.letto && !lettoObbligatorio(camera, persone))
  const letto = !!camera.has_extra_bed && (manuale || lettoObbligatorio(camera, persone)) && lettoLiberoPer(n, persone, ctx)
  return { ...n, persone, letto, listinoLetto: letto ? lettoAggiuntivoANotte(camera, persone) : undefined }
}

export function erroreNuovaNotte(n: NotteStriscia, ctx: ContestoNotti) {
  const camera = ctx.camere.find(c => c.id === n.cameraId)
  if (!camera) return null // camera mancante già controllata dal piano
  const errore = avvisoCapienza(camera, n.persone)
  if (errore) return titoloNotte(n.iso) + ' · ' + errore
  if (lettoObbligatorio(camera, n.persone) && !n.letto)
    return titoloNotte(n.iso) + ' · Letti insufficienti. Riduci gli ospiti o cambia camera.'
  return null
}
