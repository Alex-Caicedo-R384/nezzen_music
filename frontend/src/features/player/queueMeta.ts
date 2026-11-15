import { useEffect } from 'react'
import { create } from 'zustand'
import { fetchTracksByIds } from '../../lib/api'
import { usePlayerStore } from './playerStore'
import type { Track } from '../../types/api'

/** Lo que la cola necesita mostrar de una canción. */
export type TrackLite = Pick<Track, 'id' | 'title' | 'artist' | 'album' | 'artwork_hash' | 'duration_ms' | 'extension' | 'availability'>
  & Partial<Pick<Track, 'codec' | 'bitrate_kbps' | 'sample_rate_hz' | 'bits_per_sample'>>

const lite = (t: TrackLite): TrackLite => ({
  id: t.id,
  title: t.title,
  artist: t.artist ?? null,
  album: t.album ?? null,
  artwork_hash: t.artwork_hash ?? null,
  duration_ms: t.duration_ms ?? null,
  extension: t.extension,
  availability: t.availability,
  codec: t.codec ?? null,
  bitrate_kbps: t.bitrate_kbps ?? null,
  sample_rate_hz: t.sample_rate_hz ?? null,
  bits_per_sample: t.bits_per_sample ?? null,
})

interface MetaState {
  meta: Record<string, TrackLite>
  prime: (tracks: TrackLite[]) => void
  clear: () => void
}

let pending = new Set<string>()
let timer: ReturnType<typeof setTimeout> | null = null
let inflight = new Set<string>()
let generation = 0

/** Caché de metadatos de la cola, separada de la cola (que solo guarda IDs). Se rellena
 *  bajo demanda (lo visible del panel, la actual y la siguiente) y con las filas que la
 *  tabla ya tiene cargadas; se refresca cuando el enriquecimiento actualiza canciones. */
export const useQueueMetaStore = create<MetaState>()((set, get) => ({
  meta: {},
  prime: (tracks) => {
    if (!tracks.length) return
    const meta = { ...get().meta }
    for (const t of tracks) meta[t.id] = lite(t)
    set({ meta })
  },
  clear: () => {
    generation++ // las respuestas de la cuenta anterior ya no pueden poblar la caché
    if (timer !== null) clearTimeout(timer)
    timer = null
    pending = new Set()
    inflight = new Set()
    set({ meta: {} })
  },
}))

/** Pide (agrupando en lotes de 200) los metadatos que falten. */
export function ensureMeta(ids: string[], force = false) {
  const have = useQueueMetaStore.getState().meta
  for (const id of ids) if (force || (!have[id] && !inflight.has(id))) pending.add(id)
  if (!pending.size || timer) return
  timer = setTimeout(flush, 30)
}

async function flush() {
  const batchGeneration = generation
  // Cada generación conserva su propio registro: el finally de una petición antigua
  // no puede quitar un ID que la cuenta nueva ya está pidiendo.
  const batchInflight = inflight
  timer = null
  const ids = [...pending]
  pending = new Set()
  for (let i = 0; i < ids.length; i += 200) {
    if (batchGeneration !== generation) return
    const chunk = ids.slice(i, i + 200)
    chunk.forEach((id) => batchInflight.add(id))
    try {
      const tracks = await fetchTracksByIds(chunk)
      if (batchGeneration !== generation) return
      useQueueMetaStore.getState().prime(tracks)
      dropTrashed(tracks)
    } catch {
      /* se reintentará cuando vuelva a hacer falta */
    } finally {
      chunk.forEach((id) => batchInflight.delete(id))
    }
  }
}

/** Lo que está en la papelera de Drive (o eliminado) sale de la cola: no se puede
 *  reproducir (el stream responde 410) y no debe aparecer. El registro se conserva. */
function dropTrashed(tracks: TrackLite[]) {
  const gone = new Set(tracks.filter((t) => t.availability === 'trashed' || t.availability === 'deleted').map((t) => t.id))
  if (!gone.size) return
  const player = usePlayerStore.getState()
  for (const entry of player.queue) if (gone.has(entry.id)) player.remove(entry.uid)
}

/** Metadatos de una canción de la cola (los pide si faltan). */
export function useTrackMeta(id: string | null | undefined): TrackLite | null {
  const m = useQueueMetaStore((s) => (id ? s.meta[id] : undefined))
  useEffect(() => {
    if (id && !m) ensureMeta([id])
  }, [id, m])
  return m ?? null
}

/** Tras enriquecer: refresca solo las canciones que ya están en la caché de la cola. */
export function refreshMetaIfQueued(ids: string[]) {
  const have = useQueueMetaStore.getState().meta
  const queued = ids.filter((id) => have[id])
  if (queued.length) ensureMeta(queued, true)
}
