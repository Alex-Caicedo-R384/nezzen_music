import { type TrackQuery, fetchTrackIds } from '../../lib/api'
import type { Track } from '../../types/api'
import { newUid, shuffled, type QueueSource, usePlayerStore } from './playerStore'
import { type TrackLite, useQueueMetaStore } from './queueMeta'

export type PlayMode = 'now' | 'next' | 'end' | 'replace'
export type CollectionQuery = Omit<TrackQuery, 'offset' | 'limit'>

/** Describe la colección para mostrarla como fuente de la cola. */
export function describeSource(q: CollectionQuery): QueueSource {
  if (q.album && !q.artist) return { kind: 'album', label: `Álbum «${q.album}»` }
  if (q.artist && !q.album) return { kind: 'artist', label: `Artista «${q.artist}»` }
  const filtered = Object.entries(q).some(([k, v]) => !['sort', 'order'].includes(k) && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))
  return filtered ? { kind: 'filtered', label: 'Vista filtrada' } : { kind: 'library', label: 'Todas las canciones' }
}

let playToken = 0

/** Política de cola automática: la cola es la colección completa (en el orden vigente de
 *  la vista) y empieza en la canción elegida. La canción suena de inmediato; la secuencia
 *  de IDs llega después sin bloquear la interfaz. Cambiar luego filtros, orden o vista no
 *  altera la cola (es una instantánea). En modo manual solo se inserta esa canción. */
export async function playFromCollection(track: TrackLite, query: CollectionQuery, known: TrackLite[] = []) {
  const p = usePlayerStore.getState()
  useQueueMetaStore.getState().prime([track, ...known])
  if (p.queueMode === 'manual') return p.playNow([track.id])
  const source = describeSource(query)
  const token = ++playToken
  p.playCollection([track.id], track.id, source) // suena ya; la colección se completa enseguida
  usePlayerStore.setState({ collectionLoading: true })
  const startUid = usePlayerStore.getState().currentUid
  const stillCurrent = () => token === playToken && usePlayerStore.getState().currentUid === startUid
  try {
    const { ids, total, truncated } = await fetchTrackIds(query)
    // Si mientras tanto el usuario eligió otra cosa, no se pisa su decisión.
    if (!stillCurrent()) return
    if (truncated) {
      usePlayerStore.setState({ queueNotice: `No se pudo cargar la colección completa (${total.toLocaleString('es')} canciones). La cola conserva la canción elegida y tus añadidos manuales.` })
      return
    }
    adoptCollection(ids, track.id, source)
  } catch {
    if (stillCurrent()) usePlayerStore.setState({ queueNotice: 'No se pudo cargar la colección. La cola conserva la canción elegida y tus añadidos manuales; vuelve a reproducir desde la biblioteca para reintentar.' })
  } finally {
    if (stillCurrent()) usePlayerStore.setState({ collectionLoading: false })
  }
}

/** Sustituye la cola provisional por la colección completa conservando la entrada actual
 *  (no se reinicia el audio) y lo añadido a mano entretanto. */
function adoptCollection(ids: string[], startId: string, source: QueueSource) {
  const s = usePlayerStore.getState()
  const cur = s.current()
  if (!cur) return
  const at = ids.indexOf(startId)
  const before = at >= 0 ? ids.slice(0, at) : []
  const after = at >= 0 ? ids.slice(at + 1) : ids
  const pending = new Set(s.pendingManual)
  const manualNext = s.queue.filter((q) => q.manual && pending.has(q.uid))
  const manualEnd = s.queue.filter((q) => q.manual && !pending.has(q.uid))
  const mk = (id: string) => ({ uid: newUid(), id })
  const collection = [...before.map(mk), cur, ...after.map(mk)]
  const queue = [...collection.slice(0, before.length + 1), ...manualNext, ...collection.slice(before.length + 1), ...manualEnd]
  let shuffleOrder = s.shuffleOrder
  if (s.shuffle) {
    const rest = shuffled(collection.map((q) => q.uid).filter((u) => u !== cur.uid))
    // Las ediciones en aleatorio viven en shuffleOrder; queue conserva el orden
    // normal al que se volverá al desactivarlo.
    const nextUids = new Set(manualNext.map((q) => q.uid))
    const endUids = new Set(manualEnd.map((q) => q.uid))
    shuffleOrder = [cur.uid, ...s.shuffleOrder.filter((u) => nextUids.has(u)), ...rest, ...s.shuffleOrder.filter((u) => endUids.has(u))]
  }
  usePlayerStore.setState({ queue, source, shuffleOrder, shufflePos: 0 })
}

/** Acciones explícitas sobre canciones concretas (menú contextual, detalles). */
export function playTracks(mode: PlayMode, tracks: TrackLite[], startId?: string) {
  if (!tracks.length) return
  useQueueMetaStore.getState().prime(tracks)
  const ids = tracks.map((t) => t.id)
  const p = usePlayerStore.getState()
  if (mode === 'now') p.playNow(ids)
  else if (mode === 'next') p.playNext(ids)
  else if (mode === 'end') p.enqueue(ids)
  else p.replaceQueue(ids, Math.max(0, startId ? ids.indexOf(startId) : 0), { kind: 'manual', label: tracks.length === 1 ? 'Una canción' : `Selección (${tracks.length})` })
}

export type { Track }
