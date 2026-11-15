import { prefetchTrack } from '../../lib/api'

/** Precalienta el inicio de una canción en el backend antes de que la pidas: al pasar el
 *  ratón ~180 ms por una fila, al hacer clic (seleccionar) o al destacar un resultado de
 *  búsqueda. Así el doble clic (o Intro) empieza al instante. Sin repetir: recuerda las
 *  últimas 24 y no hace más de una petición cada 150 ms. */
const recent: string[] = []
let lastAt = 0
let pending: ReturnType<typeof setTimeout> | null = null

export function warmTrack(id: string, now = false): void {
  if (recent.includes(id)) return
  const go = () => {
    pending = null
    const t = performance.now()
    if (t - lastAt < 150) { pending = setTimeout(go, 150); return }
    lastAt = t
    recent.push(id)
    if (recent.length > 24) recent.shift()
    void prefetchTrack(id)
  }
  if (pending) clearTimeout(pending)
  if (now) go()
  else pending = setTimeout(go, 180)
}

/** Cancela un precalentamiento por hover que aún no se lanzó (el ratón ya salió). */
export function coolTrack(): void {
  if (pending) { clearTimeout(pending); pending = null }
}
