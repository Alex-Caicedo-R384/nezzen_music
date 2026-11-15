import { useVirtualizer } from '@tanstack/react-virtual'
import { ChevronDown, ChevronUp, History, ListX, Music2, Shuffle, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { formatDuration } from '../../lib/format'
import { cn } from '../../lib/utils'
import { TrackArtwork } from '../library/Artwork'
import { usePlayerStore } from './playerStore'
import { useTrackMeta } from './queueMeta'

export function Equalizer({ paused }: { paused?: boolean }) {
  return (
    <span className="nz-eq inline-flex h-3 items-end gap-[2px]" data-paused={paused} aria-hidden>
      <span />
      <span />
      <span />
    </span>
  )
}

function Row({ uid, id, kind, playing, index, count }: { uid: string; id: string; kind: 'current' | 'manual' | 'auto' | 'history'; playing?: boolean; index?: number; count?: number }) {
  const m = useTrackMeta(id)
  const { playUid, remove, moveUpcoming } = usePlayerStore.getState()
  const title = m?.title ?? 'Cargando…'
  const isCurrent = kind === 'current'
  const movable = kind === 'manual' || kind === 'auto'
  // La primera de las próximas (orden efectivo real) se destaca como «Siguiente».
  const isNext = movable && index === 0
  return (
    <div className={cn('group relative flex h-[52px] items-center gap-2.5 rounded-xl px-2 transition-colors duration-[var(--motion-feedback)] hover:bg-hover', isCurrent && 'bg-linear-to-r from-accent-soft to-chip shadow-[inset_0_1px_0_var(--rim-light),inset_3px_0_0_var(--accent)] hover:from-accent-soft', isNext && 'bg-chip shadow-[inset_0_0_0_1px_var(--line)]', kind === 'history' && 'opacity-60')}>
      <button className="flex min-w-0 flex-1 items-center gap-2.5 text-left" onClick={() => playUid(uid)} aria-label={`Reproducir ${title}`} aria-current={isCurrent ? 'true' : undefined}>
        <span className="relative shrink-0">
          {m ? <TrackArtwork track={m} size={36} className="nz-art-frame rounded-lg" /> : <span className="nz-skel block size-9 rounded-lg" />}
          {isCurrent && <span className="absolute inset-0 grid place-items-center rounded-lg bg-black/45"><Equalizer paused={!playing} /></span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[13px] font-medium', isCurrent ? 'text-accent' : 'text-fg')}>{title}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-caption text-faint">
            {isNext && <span className="shrink-0 rounded bg-accent-soft px-1 text-[9.5px] font-semibold uppercase tracking-[0.08em] text-accent">Siguiente</span>}
            <span className="truncate">{m ? (m.artist ?? 'Artista desconocido') : ' '}</span>
          </span>
        </span>
        {m?.duration_ms != null && <span className={cn('shrink-0 text-[11px] tabular-nums text-faint transition-opacity duration-[var(--motion-feedback)]', !isCurrent && kind !== 'history' && 'lg:group-hover:opacity-0 lg:group-focus-within:opacity-0')}>{formatDuration(m.duration_ms)}</span>}
      </button>
      {!isCurrent && kind !== 'history' && (
        // Escritorio: superpuestas a la derecha al pasar el ratón o con foco (no restan ancho al
        // título); táctil: siempre visibles en su sitio.
        <span className="flex shrink-0 items-center opacity-0 transition-opacity duration-[var(--motion-feedback)] group-hover:opacity-100 group-focus-within:opacity-100 max-lg:opacity-100 lg:absolute lg:inset-y-0 lg:right-1 lg:rounded-r-xl lg:bg-linear-to-l lg:from-surface lg:from-60% lg:to-transparent lg:pl-6">
          {movable && (
            <>
              <button className="grid size-6 place-items-center rounded-full text-faint hover:bg-hover hover:text-fg disabled:opacity-30" disabled={index === 0} onClick={() => moveUpcoming(uid, -1)} aria-label={`Subir ${title}`}>
                <ChevronUp size={13} />
              </button>
              <button className="grid size-6 place-items-center rounded-full text-faint hover:bg-hover hover:text-fg disabled:opacity-30" disabled={count !== undefined && index === count - 1} onClick={() => moveUpcoming(uid, 1)} aria-label={`Bajar ${title}`}>
                <ChevronDown size={13} />
              </button>
            </>
          )}
          <button className="grid size-6 place-items-center rounded-full text-faint hover:bg-hover hover:text-red-400" onClick={() => remove(uid)} aria-label={`Quitar ${title} de la cola`}>
            <X size={13} />
          </button>
        </span>
      )}
    </div>
  )
}

type Item = { type: 'header'; label: string } | { type: 'row'; uid: string; id: string; kind: 'current' | 'manual' | 'auto' | 'history'; index?: number }

/** Cola de reproducción: independiente de la biblioteca, los filtros y la búsqueda.
 *  Lista virtualizada (colas de miles de canciones) en el orden real de reproducción. */
export function QueuePanel() {
  const queue = usePlayerStore((s) => s.queue)
  const currentUid = usePlayerStore((s) => s.currentUid)
  const shuffle = usePlayerStore((s) => s.shuffle)
  const shuffleOrder = usePlayerStore((s) => s.shuffleOrder)
  const shufflePos = usePlayerStore((s) => s.shufflePos)
  const pendingManual = usePlayerStore((s) => s.pendingManual)
  const history = usePlayerStore((s) => s.history)
  const source = usePlayerStore((s) => s.source)
  const queueMode = usePlayerStore((s) => s.queueMode)
  const collectionLoading = usePlayerStore((s) => s.collectionLoading)
  const queueNotice = usePlayerStore((s) => s.queueNotice)
  const playing = usePlayerStore((s) => s.status === 'playing')
  const { clear, setQueueMode } = usePlayerStore.getState()
  const [showHistory, setShowHistory] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  const items = useMemo<Item[]>(() => {
    const byUid = new Map(queue.map((q) => [q.uid, q]))
    const up = usePlayerStore.getState().upcoming()
    const manual = new Set(pendingManual)
    const out: Item[] = []
    if (showHistory && history.length) {
      out.push({ type: 'header', label: 'Historial' })
      for (const u of history.slice(-50)) {
        const q = byUid.get(u)
        if (q) out.push({ type: 'row', uid: u, id: q.id, kind: 'history' })
      }
    }
    const cur = currentUid ? byUid.get(currentUid) : null
    if (cur) {
      out.push({ type: 'header', label: 'Reproduciendo' })
      out.push({ type: 'row', uid: cur.uid, id: cur.id, kind: 'current' })
    }
    // Los encabezados siguen bloques contiguos: reagrupar por tipo alteraría el
    // orden mostrado cuando se mueve una manual entre las automáticas.
    let previous: 'manual' | 'auto' | null = null
    up.forEach((u, i) => {
      const q = byUid.get(u)
      if (!q) return
      const kind = manual.has(u) ? 'manual' : 'auto'
      if (kind !== previous) out.push({ type: 'header', label: kind === 'manual' ? 'A continuación (añadidas por ti)' : `Después${source ? ` · ${source.label}` : ''}${shuffle ? ' · aleatorio' : ''}` })
      out.push({ type: 'row', uid: u, id: q.id, kind, index: i })
      previous = kind
    })
    return out
    // shuffleOrder/shufflePos cambian el orden de reproducción
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, currentUid, shuffle, shuffleOrder, shufflePos, pendingManual, history, showHistory, source])

  const total = items.filter((i) => i.type === 'row' && i.kind !== 'history').length
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (items[i].type === 'header' ? 30 : 54),
    overscan: 8,
    initialRect: { width: 300, height: 600 },
  })

  if (!queue.length) {
    return (
      <div className="flex flex-col items-center gap-2 py-10 text-center text-muted">
        <div className="grid size-12 place-items-center rounded-2xl border border-line bg-hover text-faint"><Music2 size={20} /></div>
        <p className="font-medium text-fg">La cola está vacía</p>
        <p className="max-w-60 text-[12px]">Haz doble clic en una canción: la cola tomará toda la colección que estás viendo, en su orden.</p>
        <QueueModeSwitch mode={queueMode} onChange={setQueueMode} />
      </div>
    )
  }

  return (
    <section aria-label="Cola de reproducción" className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
        <span aria-live="polite" className="min-w-0 truncate">
          {queue.length.toLocaleString('es')} {queue.length === 1 ? 'canción' : 'canciones'}
          {shuffle && <Shuffle size={11} className="ml-1 inline text-accent" aria-label="aleatorio" />}
        </span>
        <span className="flex items-center gap-1">
          <button className={cn('flex items-center gap-1 rounded-full px-2 py-1 hover:bg-hover hover:text-fg', showHistory && 'text-accent')} onClick={() => setShowHistory((x) => !x)} aria-pressed={showHistory}>
            <History size={13} /> Historial
          </button>
          <button className="flex items-center gap-1 rounded-full px-2 py-1 hover:bg-hover hover:text-fg" onClick={clear}>
            <ListX size={13} /> Limpiar cola
          </button>
        </span>
      </div>
      <QueueModeSwitch mode={queueMode} onChange={setQueueMode} />
      {collectionLoading && <p role="status" className="px-2 text-[12px] text-muted">Preparando la cola de la colección…</p>}
      {queueNotice && <p role="status" className="rounded-xl border border-line bg-hover px-3 py-2 text-[12px] text-muted">{queueNotice}</p>}
      <div ref={scrollRef} className="nz-scroll min-h-0 flex-1 overflow-y-auto" role="list" aria-label={`Próximas canciones (${total})`}>
        <div style={{ height: v.getTotalSize(), position: 'relative' }}>
          {v.getVirtualItems().map((vi) => {
            const it = items[vi.index]
            return (
              <div key={it.type === 'header' ? `h${vi.index}` : it.uid} role={it.type === 'row' ? 'listitem' : undefined} className="absolute left-0 top-0 w-full" style={{ transform: `translateY(${vi.start}px)` }}>
                {it.type === 'header' ? (
                  <p className="truncate px-2 pb-1 pt-2.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-faint" title={it.label}>{it.label}</p>
                ) : (
                  <Row uid={it.uid} id={it.id} kind={it.kind} playing={playing} index={it.index} count={total - 1} />
                )}
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}

function QueueModeSwitch({ mode, onChange }: { mode: 'auto' | 'manual'; onChange: (m: 'auto' | 'manual') => void }) {
  return (
    <div role="radiogroup" aria-label="Modo de cola" className="flex rounded-full border border-line bg-hover p-0.5 text-[11px]">
      {(
        [
          ['auto', 'Cola automática', 'Doble clic: toda la colección visible'],
          ['manual', 'Cola manual', 'Doble clic: solo esa canción, tras la actual'],
        ] as const
      ).map(([id, label, title]) => (
        <button key={id} role="radio" aria-checked={mode === id} title={title} onClick={() => onChange(id)} className={cn('flex-1 rounded-full px-2 py-1 text-muted transition-colors hover:text-fg', mode === id && 'nz-segment-active text-accent-fg hover:text-accent-fg')}>
          {label}
        </button>
      ))}
    </div>
  )
}
