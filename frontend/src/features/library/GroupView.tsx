import { keepPreviousData, useQueries } from '@tanstack/react-query'
import { useVirtualizer } from '@tanstack/react-virtual'
import { CloudOff, Disc3, Mic2, Play, Search, Tags } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { coverUrl, fetchAlbums, fetchArtists, fetchGenres, type GroupKind } from '../../lib/api'
import { formatCount, formatLongDuration } from '../../lib/format'
import { playGroup, scopeFor } from './groupActions'
import { cn } from '../../lib/utils'
import type { AlbumGroup, ArtistGroup, CoverRef, GenreGroup } from '../../types/api'
import { useDebounced } from '../../hooks/useDebounced'
import type { LibraryScope } from './libraryStore'
import { LibraryState } from './LibraryState'
import './library.css'

const PAGE = 60
type Item = AlbumGroup | ArtistGroup | GenreGroup

const META: Record<GroupKind, { title: string; eyebrow: string; icon: typeof Disc3; noun: [string, string]; sorts: [string, string][]; min: number; extra: number; aspect: number }> = {
  albums: { title: 'Álbumes', eyebrow: 'Biblioteca · por álbum', icon: Disc3, noun: ['álbum', 'álbumes'], sorts: [['name', 'Nombre'], ['artist', 'Artista'], ['tracks', 'Canciones'], ['year', 'Año'], ['recent', 'Añadidos recientemente']], min: 168, extra: 62, aspect: 1 },
  artists: { title: 'Artistas', eyebrow: 'Biblioteca · por artista', icon: Mic2, noun: ['artista', 'artistas'], sorts: [['name', 'Nombre'], ['tracks', 'Canciones'], ['recent', 'Añadidos recientemente']], min: 150, extra: 58, aspect: 1 },
  genres: { title: 'Géneros', eyebrow: 'Biblioteca · por género', icon: Tags, noun: ['género', 'géneros'], sorts: [['tracks', 'Canciones'], ['name', 'Nombre']], min: 220, extra: 0, aspect: 0.42 },
}
const FETCH = { albums: fetchAlbums, artists: fetchArtists, genres: fetchGenres }
const defaultOrder = (sort: string): 'asc' | 'desc' => (sort === 'tracks' || sort === 'year' || sort === 'recent' ? 'desc' : 'asc')

function useGroupPages(kind: GroupKind, q: string, sort: string, first: number, last: number) {
  const pages = useMemo(() => {
    const a = Math.floor(Math.max(0, first) / PAGE), b = Math.max(a, Math.floor(Math.max(0, last) / PAGE))
    return Array.from({ length: b - a + 1 }, (_, i) => a + i)
  }, [first, last])
  const order = defaultOrder(sort)
  const all = [0, ...pages.filter((p) => p !== 0)]
  const results = useQueries({
    queries: all.map((page) => ({
      queryKey: ['groups', kind, q, sort, order, page],
      queryFn: ({ signal }: { signal: AbortSignal }) => FETCH[kind]({ q: q || undefined, sort, order, offset: page * PAGE, limit: PAGE }, signal),
      placeholderData: page === 0 ? keepPreviousData : undefined,
      staleTime: 30_000,
    })),
  })
  const items = useMemo(() => {
    const m = new Map<number, Item>()
    results.forEach((r, i) => r.data?.items.forEach((it, j) => m.set(all[i] * PAGE + j, it as Item)))
    return m
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.map((r) => r.dataUpdatedAt).join(','), all.join(',')])
  return { items, total: results[0].data?.total ?? 0, loading: results[0].isPending, error: results[0].error, refetch: () => results[0].refetch() }
}

export function GroupView({ kind, onOpen }: { kind: GroupKind; onOpen: (scope: LibraryScope) => void }) {
  const meta = META[kind]
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState(meta.sorts[0][0])
  const q = useDebounced(query.trim(), 250)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const gap = 16
  const inner = Math.max(0, width - 32)
  const cols = Math.max(kind === 'genres' ? 1 : 2, Math.floor((inner + gap) / (meta.min + gap)))
  const cardW = cols ? (inner - gap * (cols - 1)) / cols : meta.min
  const rowH = Math.round(cardW * meta.aspect + meta.extra + gap)
  const [range, setRange] = useState<[number, number]>([0, PAGE])
  const { items, total, loading, error, refetch } = useGroupPages(kind, q, sort, range[0], range[1])
  const rows = Math.ceil(total / cols)
  const virtualizer = useVirtualizer({ count: rows, getScrollElement: () => scrollRef.current, estimateSize: () => rowH, overscan: 3 })
  useEffect(() => { virtualizer.measure() }, [rowH, virtualizer])
  const vrows = virtualizer.getVirtualItems()
  const firstRow = vrows[0]?.index ?? 0, lastRow = vrows[vrows.length - 1]?.index ?? 0
  useEffect(() => {
    const a = firstRow * cols, b = (lastRow + 1) * cols
    setRange((r) => (r[0] === a && r[1] === b ? r : [a, b]))
  }, [firstRow, lastRow, cols])
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }) }, [q, sort])
  const open = useCallback((it: Item) => onOpen(scopeFor(kind, it)), [kind, onOpen])
  const Icon = meta.icon

  return <section className="flex h-full min-h-0 flex-col" aria-label={meta.title}>
    <header className="nz-lib-header aurora-halo flex flex-wrap items-end justify-between gap-x-4 gap-y-3 px-4 pb-3 pt-5 sm:px-6">
      <div className="min-w-0">
        <p className="nz-eyebrow">{meta.eyebrow}</p>
        <h1 className="nz-lib-title">{meta.title}</h1>
        <p className="mt-0.5 text-[12px] text-muted" aria-live="polite">{loading ? 'Cargando…' : formatCount(total, meta.noun[0], meta.noun[1])}{q && !loading ? ` para «${q}»` : ''}</p>
      </div>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        <label className="nz-search-field min-w-0 flex-1 sm:w-64 sm:flex-none">
          <Search size={14} aria-hidden />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Buscar ${meta.noun[1]}`} aria-label={`Buscar ${meta.noun[1]}`} />
        </label>
        <select className="nz-select" aria-label="Ordenar por" value={sort} onChange={(e) => setSort(e.target.value)}>
          {meta.sorts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
    </header>
    <div ref={scrollRef} className="nz-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-4" role="list" aria-label={meta.title} aria-busy={loading}>
      {error ? <LibraryState tone="error" icon={<CloudOff size={26} />} title={`No se pudieron cargar los ${meta.noun[1]}`} text={error.message} action={{ label: 'Reintentar', onClick: () => void refetch() }} />
        : !loading && total === 0 ? <LibraryState icon={<Icon size={26} />} title={q ? 'Sin resultados' : `Aún no hay ${meta.noun[1]}`} text={q ? `Ningún ${meta.noun[0]} coincide con «${q}».` : 'Aparecerán cuando se lean los metadatos de tus canciones.'} action={q ? { label: 'Limpiar búsqueda', onClick: () => setQuery('') } : undefined} />
        : <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {vrows.map((vr) => <div key={vr.key} className="absolute left-0 top-0 grid w-full" style={{ transform: `translateY(${vr.start}px)`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap }}>
            {Array.from({ length: cols }, (_, c) => {
              const index = vr.index * cols + c
              if (index >= total) return <div key={c} />
              const it = items.get(index)
              return it ? <GroupCard key={c} kind={kind} item={it} index={index} total={total} onOpen={open} /> : <div key={c} className="nz-card-skeleton" style={{ height: rowH - gap }} aria-hidden />
            })}
          </div>)}
        </div>}
    </div>
  </section>
}

const GroupCard = memo(function GroupCard({ kind, item, index, total, onOpen }: { kind: GroupKind; item: Item; index: number; total: number; onOpen: (it: Item) => void }) {
  const scope = scopeFor(kind, item)
  const count = (item as AlbumGroup).tracks
  const sub = kind === 'albums'
    ? [(item as AlbumGroup).album ? (item as AlbumGroup).artist ?? 'Artista desconocido' : 'Sin álbum identificado', (item as AlbumGroup).year].filter(Boolean).join(' · ')
    : kind === 'artists' ? formatCount((item as ArtistGroup).albums, 'álbum', 'álbumes') : formatCount((item as GenreGroup).artists, 'artista', 'artistas')
  const label = `${scope.title}${kind === 'albums' ? `, ${sub}` : ''}, ${formatCount(count, 'canción', 'canciones')}`
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(item) } }
  return <div role="listitem" aria-setsize={total} aria-posinset={index + 1} className={cn('nz-card group', `nz-card-${kind}`)}>
    <div role="button" tabIndex={0} className="nz-card-hit" aria-label={`Abrir ${label}`} onClick={() => onOpen(item)} onKeyDown={onKey}>
      <Cover kind={kind} covers={scope.covers} title={scope.title} />
      <div className="nz-card-text">
        <p className="nz-card-title" title={scope.title}>{scope.title}</p>
        <p className="nz-card-sub">{kind === 'genres' ? `${formatCount(count, 'canción', 'canciones')} · ${sub}` : sub}{kind === 'albums' && (item as AlbumGroup).duration_ms > 0 ? <span className="sr-only"> · {formatLongDuration((item as AlbumGroup).duration_ms)}</span> : null}</p>
      </div>
    </div>
    <button className="nz-card-play nz-ctl-primary" aria-label={`Reproducir ${scope.title}`} title="Reproducir" onClick={() => void playGroup(scope)}><Play size={16} fill="currentColor" className="translate-x-px" /></button>
  </div>
})

/** Portada del grupo; sin portada, un monograma con color derivado del nombre (sin imágenes). */
function Cover({ kind, covers, title }: { kind: GroupKind; covers: CoverRef[]; title: string }) {
  if (kind === 'artists' && covers.length >= 4) {
    return <div className="nz-card-cover nz-cover-mosaic" aria-hidden>{covers.slice(0, 4).map((c) => <img key={c.hash} src={coverUrl(c)!} alt="" loading="lazy" decoding="async" />)}</div>
  }
  const src = coverUrl(covers[0])
  return <div className="nz-card-cover" aria-hidden>
    {src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <Monogram text={title} />}
  </div>
}

export function Monogram({ text }: { text: string }) {
  let h = 0
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) % 360
  const initial = (text.trim()[0] ?? '♪').toUpperCase()
  return <span className="nz-monogram" style={{ '--mono-h': h } as React.CSSProperties}>{initial}</span>
}
