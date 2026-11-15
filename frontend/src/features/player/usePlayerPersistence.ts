import { useEffect } from 'react'
import { fetchPreference, savePreference } from '../../lib/api'
import { MAX_VOLUME, newUid, type QueueEntry, type QueueMode, type QueueSource, type Repeat, usePlayerStore } from './playerStore'
import { useQueueMetaStore } from './queueMeta'

/** Cola guardada de forma compacta: IDs en orden y el resto como índices de esa lista
 *  (≈40 bytes por canción; una cola de 10 000 canciones cabe holgadamente). */
interface SavedQueueV2 {
  v: 2
  ids: string[]
  manual: number[]
  current: number | null
  shuffleOrder: number[]
  pendingManual: number[]
  history: number[]
  position: number
  source: QueueSource | null
}
interface SavedQueueV1 {
  items: { uid: string; id: string }[]
  currentUid: string | null
  position: number
  shuffleOrder: string[]
}
interface SavedSettings {
  volume: number
  muted: boolean
  repeat: Repeat
  shuffle: boolean
  defaultSpeed: number
  queueMode: QueueMode
}

const MAX_SPEEDS = 2000

export function encodeQueue(): SavedQueueV2 {
  const s = usePlayerStore.getState()
  const index = new Map(s.queue.map((q, i) => [q.uid, i]))
  const idx = (uids: string[]) => uids.map((u) => index.get(u)).filter((i): i is number => i !== undefined)
  return {
    v: 2,
    ids: s.queue.map((q) => q.id),
    manual: s.queue.flatMap((q, i) => (q.manual ? [i] : [])),
    current: s.currentUid ? (index.get(s.currentUid) ?? null) : null,
    shuffleOrder: idx(s.shuffleOrder),
    pendingManual: idx(s.pendingManual),
    history: idx(s.history.slice(-200)),
    position: Math.floor(s.position),
    source: s.source,
  }
}

export function decodeQueue(raw: unknown): Partial<ReturnType<typeof usePlayerStore.getState>> | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<SavedQueueV2> & Partial<SavedQueueV1>
  let queue: QueueEntry[]
  let currentUid: string | null = null
  let shuffleOrder: string[] = []
  let pendingManual: string[] = []
  let history: string[] = []
  if (r.v === 2 && Array.isArray(r.ids)) {
    const manual = new Set(r.manual ?? [])
    queue = r.ids.filter((id) => typeof id === 'string').map((id, i) => (manual.has(i) ? { uid: newUid(), id, manual: true } : { uid: newUid(), id }))
    const at = (i: unknown) => (typeof i === 'number' && queue[i] ? queue[i].uid : null)
    const many = (xs: unknown) => (Array.isArray(xs) ? (xs.map(at).filter(Boolean) as string[]) : [])
    currentUid = at(r.current)
    shuffleOrder = many(r.shuffleOrder)
    pendingManual = many(r.pendingManual)
    history = many(r.history)
  } else if (Array.isArray(r.items)) {
    // Formato anterior (instantáneas con título): solo se conservan los IDs.
    queue = r.items.filter((i) => i && typeof i.id === 'string').map((i) => ({ uid: i.uid || newUid(), id: i.id }))
    const uids = new Set(queue.map((q) => q.uid))
    currentUid = r.currentUid && uids.has(r.currentUid) ? r.currentUid : null
    shuffleOrder = Array.isArray(r.shuffleOrder) ? (r.shuffleOrder as unknown[]).filter((u): u is string => typeof u === 'string' && uids.has(u)) : []
  } else return null
  return {
    queue,
    currentUid,
    shuffleOrder,
    shufflePos: currentUid ? Math.max(0, shuffleOrder.indexOf(currentUid)) : 0,
    pendingManual,
    history,
    source: r.source ?? (queue.length ? { kind: 'manual', label: 'Cola restaurada' } : null),
    position: currentUid ? Math.max(0, Number(r.position) || 0) : 0,
    status: currentUid ? 'paused' : 'idle',
  }
}

/** Guarda y restaura (por cuenta, en SQLite) la cola, la posición, los ajustes y las
 *  velocidades por canción. Al restaurar no se reproduce nada automáticamente. */
export function usePlayerPersistence() {
  useEffect(() => {
    let ready = false
    let cancelled = false
    const timers: Record<string, ReturnType<typeof setTimeout>> = {}
    const save = (key: string, value: () => unknown, delay: number) => {
      clearTimeout(timers[key])
      timers[key] = setTimeout(() => void savePreference(key, value()).catch(() => {}), delay)
    }
    Promise.allSettled([
      fetchPreference<unknown>('player.queue'),
      fetchPreference<SavedSettings>('player.settings'),
      fetchPreference<Record<string, number>>('player.speeds'),
    ]).then(([q, st, sp]) => {
      if (cancelled) return
      const patch: Partial<ReturnType<typeof usePlayerStore.getState>> = {}
      if (!usePlayerStore.getState().queue.length && q.status === 'fulfilled') Object.assign(patch, decodeQueue(q.value.value) ?? {})
      const settings = st.status === 'fulfilled' ? st.value.value : null
      if (settings) {
        if (typeof settings.volume === 'number') patch.volume = Math.min(MAX_VOLUME, Math.max(0, settings.volume))
        if (typeof settings.muted === 'boolean') patch.muted = settings.muted
        if (['off', 'all', 'one'].includes(settings.repeat)) patch.repeat = settings.repeat
        if (typeof settings.shuffle === 'boolean') patch.shuffle = settings.shuffle && !!patch.shuffleOrder?.length
        if (typeof settings.defaultSpeed === 'number') patch.defaultSpeed = Math.min(2, Math.max(0.5, settings.defaultSpeed))
        if (settings.queueMode === 'auto' || settings.queueMode === 'manual') patch.queueMode = settings.queueMode
      }
      const speeds = sp.status === 'fulfilled' ? sp.value.value : null
      if (speeds && typeof speeds === 'object') {
        patch.speeds = Object.fromEntries(Object.entries(speeds).filter(([, v]) => typeof v === 'number' && v >= 0.5 && v <= 2))
      }
      usePlayerStore.getState().hydrate(patch)
      ready = true
    })

    let lastPos = 0
    const unsub = usePlayerStore.subscribe((s, prev) => {
      if (!ready) return
      if (s.queue !== prev.queue || s.currentUid !== prev.currentUid || s.shuffleOrder !== prev.shuffleOrder || s.source !== prev.source || Math.abs(s.position - lastPos) > 10) {
        lastPos = s.position
        save('player.queue', encodeQueue, 1000)
      }
      if (s.volume !== prev.volume || s.muted !== prev.muted || s.repeat !== prev.repeat || s.shuffle !== prev.shuffle || s.defaultSpeed !== prev.defaultSpeed || s.queueMode !== prev.queueMode) {
        save('player.settings', () => {
          const c = usePlayerStore.getState()
          return { volume: c.volume, muted: c.muted, repeat: c.repeat, shuffle: c.shuffle, defaultSpeed: c.defaultSpeed, queueMode: c.queueMode } satisfies SavedSettings
        }, 600)
      }
      if (s.speeds !== prev.speeds) {
        save('player.speeds', () => Object.fromEntries(Object.entries(usePlayerStore.getState().speeds).slice(-MAX_SPEEDS)), 600)
      }
    })
    return () => {
      cancelled = true
      unsub()
      Object.values(timers).forEach(clearTimeout)
      usePlayerStore.getState().reset()
      useQueueMetaStore.getState().clear()
    }
  }, [])
}
