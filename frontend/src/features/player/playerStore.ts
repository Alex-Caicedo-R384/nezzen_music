import { create } from 'zustand'

/** Entrada de la cola: solo identidad. Título, artista o portada salen de la caché de
 *  metadatos (`useQueueMeta`), que se actualiza al enriquecer: nunca quedan obsoletos. */
export interface QueueEntry {
  uid: string // entrada de la cola (la misma canción puede aparecer dos veces)
  id: string // ID de la canción
  manual?: boolean // añadida a mano («a continuación» / «al final»)
}

/** De dónde salió la cola (se muestra en el panel de cola). */
export interface QueueSource {
  kind: 'library' | 'album' | 'artist' | 'filtered' | 'search' | 'manual'
  label: string
}

export type Repeat = 'off' | 'all' | 'one'
export type PlayStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error'
export type QueueMode = 'auto' | 'manual'

export const SPEEDS = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const
export const MIN_SPEED = 0.5
/** Volumen máximo: 2 = 200 % (lo que pasa de 1 lo amplifica Web Audio con limitador). */
export const MAX_VOLUME = 2
export const MAX_SPEED = 2
const HISTORY_MAX = 200

let seq = 0
export const newUid = () => `q${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`
const entries = (ids: string[], manual = false): QueueEntry[] => ids.map((id) => (manual ? { uid: newUid(), id, manual } : { uid: newUid(), id }))
const clampSpeed = (r: number) => Math.round(Math.min(MAX_SPEED, Math.max(MIN_SPEED, r)) * 100) / 100

export function shuffled<T>(xs: T[]): T[] {
  const a = [...xs]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

export interface PlayerState {
  /** Instantánea de la colección en su orden (más las entradas manuales insertadas). */
  queue: QueueEntry[]
  source: QueueSource | null
  currentUid: string | null
  /** Aleatorio: permutación de uids y posición actual (sin repeticiones dentro del ciclo). */
  shuffle: boolean
  shuffleOrder: string[]
  shufflePos: number
  /** Entradas «a continuación» aún pendientes; las nuevas se insertan detrás (FIFO). */
  pendingManual: string[]
  /** Reproducidas antes (uids), para «Anterior» en cualquier modo. */
  history: string[]
  repeat: Repeat
  queueMode: QueueMode
  collectionLoading: boolean
  queueNotice: string | null
  wantsPlay: boolean
  status: PlayStatus
  error: string | null
  position: number
  duration: number
  buffered: number
  volume: number
  muted: boolean
  defaultSpeed: number
  speeds: Record<string, number>
  seekRequest: { t: number; n: number } | null
  reloadNonce: number
  hydrated: boolean

  current: () => QueueEntry | null
  /** uids en orden de reproducción a partir de la actual (excluida). */
  upcoming: () => string[]
  speedFor: (trackId: string | null | undefined) => number
  /** Cola automática: toda la colección (IDs ordenados) empezando por `startId`. */
  playCollection: (ids: string[], startId: string, source: QueueSource) => void
  playNow: (ids: string[]) => void
  playNext: (ids: string[]) => void
  enqueue: (ids: string[]) => void
  replaceQueue: (ids: string[], startIndex?: number, source?: QueueSource) => void
  playUid: (uid: string) => void
  remove: (uid: string) => void
  moveUpcoming: (uid: string, delta: number) => void
  clear: () => void
  next: (auto?: boolean) => void
  prev: () => void
  togglePlay: () => void
  play: () => void
  pause: () => void
  stop: () => void
  seek: (t: number) => void
  setVolume: (v: number) => void
  toggleMute: () => void
  cycleRepeat: () => void
  toggleShuffle: () => void
  setQueueMode: (m: QueueMode) => void
  setTrackSpeed: (trackId: string, rate: number) => void
  resetTrackSpeed: (trackId: string) => void
  setDefaultSpeed: (rate: number) => void
  report: (p: Partial<Pick<PlayerState, 'status' | 'error' | 'position' | 'duration' | 'buffered' | 'wantsPlay'>>) => void
  hydrate: (p: Partial<PlayerState>) => void
  reset: () => void
}

const INITIAL = {
  queue: [] as QueueEntry[],
  source: null as QueueSource | null,
  currentUid: null as string | null,
  shuffle: false,
  shuffleOrder: [] as string[],
  shufflePos: 0,
  pendingManual: [] as string[],
  history: [] as string[],
  repeat: 'off' as Repeat,
  queueMode: 'auto' as QueueMode,
  collectionLoading: false,
  queueNotice: null as string | null,
  wantsPlay: false,
  status: 'idle' as PlayStatus,
  error: null as string | null,
  position: 0,
  duration: 0,
  buffered: 0,
  volume: 0.8,
  muted: false,
  defaultSpeed: 1,
  speeds: {} as Record<string, number>,
  seekRequest: null as { t: number; n: number } | null,
  reloadNonce: 0,
  hydrated: false,
}

const MANUAL: QueueSource = { kind: 'manual', label: 'Cola manual' }

export const usePlayerStore = create<PlayerState>()((set, get) => {
  const bumpSeek = (t = 0) => ({ seekRequest: { t, n: (get().seekRequest?.n ?? 0) + 1 } })
  /** Cambia de canción. `fromHistory` = vuelta atrás (no se apila de nuevo). */
  const goTo = (uid: string | null, opts: { fromHistory?: boolean; keepPlay?: boolean } = {}) => {
    const s = get()
    const history = !opts.fromHistory && s.currentUid && uid !== s.currentUid ? [...s.history, s.currentUid].slice(-HISTORY_MAX) : s.history
    set({
      currentUid: uid,
      collectionLoading: false,
      queueNotice: null,
      history,
      shufflePos: s.shuffle && uid ? Math.max(0, s.shuffleOrder.indexOf(uid)) : s.shufflePos,
      pendingManual: s.pendingManual.filter((u) => u !== uid),
      wantsPlay: opts.keepPlay === undefined ? !!uid : opts.keepPlay && !!uid,
      status: uid ? 'loading' : 'idle',
      error: null,
      position: 0,
      duration: 0,
      buffered: 0,
    })
  }
  /** Inserta tras la actual y tras las manuales pendientes. */
  const insertAfterCurrent = (list: string[], order: string[], pending: string[], current: string | null) => {
    let at = -1
    for (const a of [current, ...pending]) if (a) at = Math.max(at, order.indexOf(a))
    const out = [...order]
    out.splice(at + 1, 0, ...list)
    return out
  }
  const freshShuffle = (queue: QueueEntry[], first: string | null) =>
    first ? [first, ...shuffled(queue.map((q) => q.uid).filter((u) => u !== first))] : shuffled(queue.map((q) => q.uid))

  return {
    ...INITIAL,

    current: () => get().queue.find((q) => q.uid === get().currentUid) ?? null,
    upcoming: () => {
      const s = get()
      if (s.shuffle) return s.shuffleOrder.slice(s.currentUid ? s.shufflePos + 1 : s.shufflePos)
      const i = s.queue.findIndex((q) => q.uid === s.currentUid)
      return s.queue.slice(i + 1).map((q) => q.uid)
    },
    speedFor: (id) => (id && get().speeds[id]) || get().defaultSpeed,

    playCollection: (ids, startId, source) => {
      const queue = entries(ids)
      let start = queue.find((q) => q.id === startId)
      if (!start) {
        start = { uid: newUid(), id: startId }
        queue.unshift(start)
      }
      set({ queue, source, pendingManual: [], shuffleOrder: get().shuffle ? freshShuffle(queue, start.uid) : [], shufflePos: 0 })
      goTo(start.uid)
    },
    playNow: (ids) => {
      if (!ids.length) return
      const s = get()
      const added = entries(ids, true)
      const uids = added.map((a) => a.uid)
      const i = s.queue.findIndex((q) => q.uid === s.currentUid)
      const queue = [...s.queue]
      queue.splice(i + 1, 0, ...added)
      set({
        queue,
        shuffleOrder: s.shuffle ? insertAfterCurrent(uids, s.shuffleOrder, [], s.currentUid) : s.shuffleOrder,
        source: s.source ?? MANUAL,
        pendingManual: [...uids.slice(1), ...s.pendingManual],
      })
      goTo(uids[0])
    },
    playNext: (ids) => {
      if (!ids.length) return
      const s = get()
      const added = entries(ids, true)
      const uids = added.map((a) => a.uid)
      const byUid = new Map([...s.queue, ...added].map((q) => [q.uid, q]))
      set({
        queue: insertAfterCurrent(uids, s.queue.map((q) => q.uid), s.pendingManual, s.currentUid).map((u) => byUid.get(u)!),
        shuffleOrder: s.shuffle ? insertAfterCurrent(uids, s.shuffleOrder, s.pendingManual, s.currentUid) : s.shuffleOrder,
        pendingManual: [...s.pendingManual, ...uids],
        source: s.source ?? MANUAL,
      })
    },
    enqueue: (ids) => {
      if (!ids.length) return
      const s = get()
      const added = entries(ids, true)
      // «Al final» conserva su significado también en orden aleatorio y nunca se
      // adelanta a las entradas explícitas de «a continuación».
      const shuffleOrder = s.shuffle ? [...s.shuffleOrder, ...added.map((a) => a.uid)] : s.shuffleOrder
      set({ queue: [...s.queue, ...added], shuffleOrder, source: s.source ?? MANUAL })
    },
    // Sustituye la cola entera: solo por acción explícita.
    replaceQueue: (ids, startIndex = 0, source = { kind: 'manual', label: 'Selección' }) => {
      const queue = entries(ids)
      const first = queue[Math.min(startIndex, queue.length - 1)]?.uid ?? null
      set({ queue, source, pendingManual: [], history: [], shuffleOrder: get().shuffle ? freshShuffle(queue, first) : [], shufflePos: 0 })
      goTo(first)
    },
    playUid: (uid) => {
      if (get().queue.some((q) => q.uid === uid)) goTo(uid)
    },
    remove: (uid) => {
      const s = get()
      if (!s.queue.some((q) => q.uid === uid)) return
      const wasCurrent = uid === s.currentUid
      const nextUid = wasCurrent ? (s.upcoming()[0] ?? null) : null
      const shuffleOrder = s.shuffleOrder.filter((u) => u !== uid)
      set({
        queue: s.queue.filter((q) => q.uid !== uid),
        shuffleOrder,
        pendingManual: s.pendingManual.filter((u) => u !== uid),
        history: s.history.filter((u) => u !== uid),
        shufflePos: s.shuffle && !wasCurrent ? Math.max(0, shuffleOrder.indexOf(s.currentUid ?? '')) : s.shufflePos,
      })
      if (!wasCurrent) return
      if (nextUid) goTo(nextUid, { keepPlay: s.wantsPlay, fromHistory: true })
      else set({ currentUid: null, wantsPlay: false, status: 'idle', position: 0, duration: 0 })
    },
    /** Reordena una próxima canción dentro del orden de reproducción vigente. */
    moveUpcoming: (uid, delta) => {
      const s = get()
      const order = s.shuffle ? [...s.shuffleOrder] : s.queue.map((q) => q.uid)
      const floor = s.shuffle ? s.shufflePos + (s.currentUid ? 1 : 0) : s.queue.findIndex((q) => q.uid === s.currentUid) + 1
      const from = order.indexOf(uid)
      const to = from + delta
      if (from < floor || to < floor || to >= order.length) return
      const targetUid = order[to]
      order.splice(from, 1)
      order.splice(to, 0, uid)
      let pendingManual = s.pendingManual
      // Durante la carga solo existen la elegida y las manuales. Mover una entrada
      // entre «a continuación» y «al final» cambia su intención para que la colección
      // que llegue después respete la posición que acaba de elegir el usuario.
      if (s.collectionLoading && s.queue.find((q) => q.uid === uid)?.manual && s.queue.find((q) => q.uid === targetUid)?.manual) {
        const pending = new Set(pendingManual)
        if (pending.has(targetUid)) pending.add(uid)
        else pending.delete(uid)
        pendingManual = order.filter((u) => pending.has(u))
      }
      if (s.shuffle) set({ shuffleOrder: order, pendingManual })
      else {
        const byUid = new Map(s.queue.map((q) => [q.uid, q]))
        set({ queue: order.map((u) => byUid.get(u)!), pendingManual })
      }
    },
    clear: () =>
      set({ queue: [], source: null, currentUid: null, shuffleOrder: [], shufflePos: 0, pendingManual: [], history: [], collectionLoading: false, queueNotice: null, wantsPlay: false, status: 'idle', error: null, position: 0, duration: 0, buffered: 0 }),

    next: (auto = false) => {
      const s = get()
      if (!s.queue.length) return
      if (auto && s.repeat === 'one' && s.currentUid) {
        set({ ...bumpSeek(0), wantsPlay: true })
        return
      }
      const up = s.upcoming()
      if (up.length) return goTo(up[0])
      // Fin del ciclo.
      if (s.repeat === 'all' || (!auto && s.repeat === 'one')) {
        if (s.shuffle) {
          // Nuevo ciclo aleatorio, evitando repetir de inmediato la que acaba de sonar.
          const order = shuffled(s.queue.map((q) => q.uid))
          if (order.length > 1 && order[0] === s.currentUid) order.push(order.shift()!)
          set({ shuffleOrder: order, shufflePos: 0 })
          return goTo(order[0])
        }
        return goTo(s.queue[0].uid)
      }
      if (auto) set({ wantsPlay: false, status: 'paused', position: 0, ...bumpSeek(0) })
    },
    prev: () => {
      const s = get()
      if (!s.queue.length) return
      if (s.position > 3 || !s.currentUid) return set(bumpSeek(0))
      // Historial real (también en aleatorio): vuelve a la que sonó antes.
      const history = [...s.history]
      while (history.length) {
        const u = history.pop()!
        if (s.queue.some((q) => q.uid === u)) {
          set({ history })
          return goTo(u, { fromHistory: true })
        }
      }
      if (!s.shuffle) {
        const i = s.queue.findIndex((q) => q.uid === s.currentUid)
        if (i > 0) return goTo(s.queue[i - 1].uid, { fromHistory: true })
        if (s.repeat === 'all') return goTo(s.queue[s.queue.length - 1].uid, { fromHistory: true })
      }
      set(bumpSeek(0))
    },
    togglePlay: () => {
      const s = get()
      if (!s.currentUid) {
        const first = s.shuffle ? s.shuffleOrder[0] : s.queue[0]?.uid
        if (first) goTo(first)
        return
      }
      if (s.status === 'error') {
        // Reintento explícito: recarga la canción (p. ej. tras reconectar Google).
        set({ wantsPlay: true, error: null, status: 'loading', reloadNonce: s.reloadNonce + 1 })
        return
      }
      set({ wantsPlay: !s.wantsPlay, error: s.wantsPlay ? s.error : null })
    },
    play: () => (get().currentUid && get().status !== 'error' ? set({ wantsPlay: true }) : get().togglePlay()),
    pause: () => set({ wantsPlay: false }),
    stop: () => set({ wantsPlay: false, status: get().currentUid ? 'paused' : 'idle', position: 0, ...bumpSeek(0) }),
    seek: (t) => set({ position: Math.max(0, t), ...bumpSeek(Math.max(0, t)) }),
    setVolume: (v) => set({ volume: Math.min(MAX_VOLUME, Math.max(0, v)), muted: v <= 0 ? get().muted : false }),
    toggleMute: () => set({ muted: !get().muted }),
    cycleRepeat: () => set({ repeat: ({ off: 'all', all: 'one', one: 'off' } as const)[get().repeat] }),
    toggleShuffle: () => {
      const s = get()
      if (s.shuffle) {
        // Vuelta al orden normal: continúa desde la posición de la actual en la colección.
        set({ shuffle: false, shuffleOrder: [], shufflePos: 0 })
        return
      }
      // La actual no se pierde y las manuales pendientes conservan su prioridad.
      const rest = shuffled(s.queue.map((q) => q.uid).filter((u) => u !== s.currentUid && !s.pendingManual.includes(u)))
      set({ shuffle: true, shuffleOrder: [...(s.currentUid ? [s.currentUid] : []), ...s.pendingManual, ...rest], shufflePos: 0 })
    },
    setQueueMode: (queueMode) => set({ queueMode }),
    setTrackSpeed: (id, rate) => set({ speeds: { ...get().speeds, [id]: clampSpeed(rate) } }),
    resetTrackSpeed: (id) => {
      const speeds = { ...get().speeds }
      delete speeds[id]
      set({ speeds })
    },
    setDefaultSpeed: (rate) => set({ defaultSpeed: clampSpeed(rate) }),
    report: (p) => set(p),
    hydrate: (p) => set({ ...p, hydrated: true }),
    reset: () => set({ ...INITIAL }),
  }
})
