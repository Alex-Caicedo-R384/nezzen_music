import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CheckSquare, CloudDownload, FolderPlus, Loader2, Play, RefreshCw, SearchX } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { artworkUrl, coverUrl, fetchStats, fetchTrackPosition } from '../../lib/api'
import { formatCount, formatDateTime, formatLongDuration, formatSize } from '../../lib/format'
import { cn } from '../../lib/utils'
import { useDebounced } from '../../hooks/useDebounced'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { useSyncActions, useSyncJob } from '../sync/useSync'
import { needsMetadata, useAutoStatus, usePrioritize } from '../enrichment/useAutoEnrichment'
import { ColumnMenu } from './ColumnMenu'
import { FilterBar } from './FilterBar'
import { filtersToQuery } from './filterQuery'
import { playGroup } from './groupActions'
import { LibraryState } from './LibraryState'
import { scopeToQuery, useLibraryStore, type LibraryScope } from './libraryStore'
import { TrackTable } from './TrackTable'
import { useTrackPages } from './useTrackPages'
import './library.css'

interface Props {
  onOpenSources: () => void
  /** Volver a la vista de agrupación desde la que se abrió el álbum/artista/género. */
  onBack?: (from: LibraryScope['from']) => void
}

const SCOPE_EYEBROW = { album: 'Álbum', artist: 'Artista', genre: 'Género' } as const
const BACK_LABEL = { albums: 'Álbumes', artists: 'Artistas', genres: 'Géneros' } as const

export function LibraryView({ onOpenSources, onBack }: Props) {
  const filters = useLibraryStore((s) => s.filters)
  const sorting = useLibraryStore((s) => s.table.sorting)
  const hydrated = useLibraryStore((s) => s.hydrated)
  const clear = useLibraryStore((s) => s.clearFilters)
  const scope = useLibraryStore((s) => s.scope)
  const debounced = useDebounced(filters, 250)
  const [range, setRange] = useState<[number, number]>([0, 0])
  const onRangeChange = useCallback((a: number, b: number) => setRange((r) => (r[0] === a && r[1] === b ? r : [a, b])), [])

  const sort = sorting[0] ?? { id: 'modified_utc', desc: true }
  const reveal = useLibraryStore((s) => s.reveal)
  const setReveal = useLibraryStore((s) => s.setReveal)
  const locate = useLibraryStore((s) => s.locate)
  // Revelado temporal: se ignoran los filtros (sin modificarlos) para mostrar una canción localizada.
  // El ámbito (álbum/artista/género abierto) se suma a los filtros con su identidad EXACTA.
  const base = useMemo(
    () => ({ ...(reveal ? {} : { ...filtersToQuery(debounced), ...scopeToQuery(scope) }), sort: sort.id, order: (sort.desc ? 'desc' : 'asc') as 'asc' | 'desc' }),
    [debounced, sort.id, sort.desc, reveal, scope],
  )
  const [scrollTo, setScrollTo] = useState<{ index: number; id: string; n: number } | null>(null)
  const [locateError, setLocateError] = useState<string | null>(null)
  const baseRef = useRef(base)
  useEffect(() => {
    baseRef.current = base
  }, [base])

  // Búsqueda global → posición exacta en el orden vigente (calculada en SQLite, no en el DOM).
  useEffect(() => {
    if (!locate) return
    let cancelled = false
    fetchTrackPosition(locate.id, baseRef.current)
      .then((p) => {
        if (cancelled) return
        useLibraryStore.getState().clearLocate() // consumida: no se repite al volver a la vista
        setLocateError(null)
        if (p.index != null) setScrollTo({ index: p.index, id: locate.id, n: locate.n })
        else if (p.visible_without_filters != null) {
          setReveal(true)
          setScrollTo({ index: p.visible_without_filters, id: locate.id, n: locate.n })
        } else setLocateError('La canción no está disponible en la biblioteca.')
      })
      .catch((e: Error) => !cancelled && setLocateError(e.message))
    return () => {
      cancelled = true
    }
  }, [locate, setReveal])
  const resetKey = JSON.stringify(base)
  const pages = useTrackPages(base, range[0], range[1])
  const stats = useQuery({ queryKey: ['stats'], queryFn: ({ signal }) => fetchStats(signal), staleTime: 10_000 })
  const job = useSyncJob().data
  const { start } = useSyncActions()
  const qc = useQueryClient()
  const running = job?.status === 'running'
  const filtered = resetKey !== JSON.stringify({ sort: sort.id, order: base.order })

  const libraryEmpty = stats.data?.visible === 0 && !filtered
  const s = stats.data
  const auto = useAutoStatus().data

  // Explorando un artista o un álbum: sus canciones cargadas pasan a prioridad media.
  const exploring = !!(debounced.artist || debounced.album || scope)
  const exploringIds = useMemo(
    () => (exploring ? [...pages.rows.values()].filter(needsMetadata).slice(0, 400).map((t) => t.id) : []),
    [exploring, pages.rows],
  )
  usePrioritize(exploringIds, { level: 'medium', delay: 600 })

  const compactFilters = useMediaQuery('(max-width: 1023px)')
  const mobile = useMediaQuery('(max-width: 767px)')
  // El modo «Seleccionar» solo existe en móvil: fuera de él se ignora (derivado, sin efecto).
  const [selectRequested, setSelectMode] = useState(false)
  const selectMode = mobile && selectRequested
  const [scrolled, setScrolled] = useState(false)

  // Mosaico: portadas de las filas YA cargadas (la tabla las pidió como miniaturas; el
  // navegador las reutiliza de su caché, así que no hay peticiones nuevas).
  const mosaic = useMemo(() => {
    if (scope?.covers.length) return scope.covers.map((c) => coverUrl(c)!).filter(Boolean)
    const seen = new Set<string>(), urls: string[] = []
    for (const [, t] of [...pages.rows.entries()].sort((a, b) => a[0] - b[0])) {
      if (urls.length >= 6) break
      if (!t.artwork_hash || seen.has(t.artwork_hash)) continue
      seen.add(t.artwork_hash)
      urls.push(artworkUrl(t, 'thumb')!)
    }
    return urls
  }, [pages.rows, scope])

  const q = debounced.q.trim()
  const title = scope ? scope.title : q ? `Resultados para «${q}»` : 'Todas las canciones'
  const eyebrow = scope ? SCOPE_EYEBROW[scope.kind] : q ? 'Biblioteca · búsqueda' : 'Biblioteca · Google Drive'

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={title}>
      <header className="nz-lib-hero" data-compact={scrolled || undefined}>
        {mosaic.length > 0 && (
          <div className="nz-hero-mosaic" aria-hidden>
            {Array.from({ length: 6 }, (_, i) => <img key={i} src={mosaic[i % mosaic.length]} alt="" decoding="async" />)}
          </div>
        )}
        <div className="nz-hero-veil" aria-hidden />
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 px-4 pb-3 pt-4 sm:px-6 sm:pt-5">
          <div className="flex min-w-0 items-end gap-4">
            {scope?.kind === 'album' && scope.covers[0] && !scrolled && <img className="nz-hero-cover nz-art-frame max-sm:hidden" src={coverUrl(scope.covers[0], 'thumb')!} alt="" />}
            <div className="min-w-0">
              {scope && onBack && (
                <button className="mb-1 flex items-center gap-1 rounded-full text-[12px] text-muted hover:text-fg" onClick={() => onBack(scope.from)}>
                  <ArrowLeft size={13} /> {BACK_LABEL[scope.from]}
                </button>
              )}
              <p className="nz-eyebrow">{eyebrow}</p>
              <h1 className="nz-lib-title">{title}</h1>
              <div className="nz-hero-collapse">
                <div className="nz-hero-secondary">
                  <p className="mt-1 text-[12px] text-muted" aria-live="polite">
                    {scope ? (
                      <>{scope.subtitle && <>{scope.subtitle} · </>}{pages.isLoading ? 'Cargando…' : formatCount(pages.total, 'canción', 'canciones')}</>
                    ) : s ? (
                      <>
                        {formatCount(s.visible, 'canción', 'canciones')}
                        {s.total_size_bytes > 0 && <> · {formatSize(s.total_size_bytes)}</>}
                        {s.total_duration_ms > 0 && <> · {formatLongDuration(s.total_duration_ms)}</>}
                      </>
                    ) : 'Cargando biblioteca…'}
                  </p>
                  {!scope && (s?.last_scan_utc || (auto && auto.counts.pending > 0)) && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {s?.last_scan_utc && <span className="nz-status-pill">Sincronizada {formatDateTime(s.last_scan_utc)}</span>}
                      {auto && auto.counts.pending > 0 && <span className="nz-status-pill" data-tone="accent">{auto.counts.pending.toLocaleString('es')} sin metadatos</span>}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {scope && (
              <button className="nz-btn-primary flex items-center gap-1.5" onClick={() => void playGroup(scope)} disabled={pages.total === 0}>
                <Play size={13} fill="currentColor" /> Reproducir
              </button>
            )}
            {mobile && pages.total > 0 && (
              <button className={cn('nz-btn-ghost flex items-center gap-1.5', selectMode && 'text-accent')} aria-pressed={selectMode} onClick={() => setSelectMode((v) => !v)}>
                <CheckSquare size={13} /> {selectMode ? 'Listo' : 'Seleccionar'}
              </button>
            )}
            <span className="max-md:hidden"><ColumnMenu /></span>
            {!scope && (
              <button
                className="nz-btn-primary flex items-center gap-1.5 disabled:opacity-50"
                onClick={() => start.mutate({ mode: 'incremental' })}
                disabled={running || start.isPending || !s?.folders}
                title={s?.folders ? 'Aplicar cambios de Google Drive' : 'Añade una carpeta primero'}
              >
                {running ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                {running ? 'Sincronizando…' : 'Actualizar'}
              </button>
            )}
          </div>
        </div>
      </header>
      {reveal && (
        <div role="status" className="mx-4 mb-2 flex items-center justify-between gap-3 rounded-lg border border-accent/30 bg-accent-soft px-3 py-1.5 text-[12px] sm:mx-6">
          <span>Mostrando todas las canciones para localizar la canción buscada. Tus filtros no se han modificado.</span>
          <button className="shrink-0 rounded-full px-2 py-0.5 font-medium text-accent hover:bg-hover" onClick={() => setReveal(false)}>Volver a mis filtros</button>
        </div>
      )}
      {locateError && <p className="mx-4 mb-2 sm:mx-6 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-400">{locateError}</p>}
      {start.error && <p className="mx-4 mb-2 sm:mx-6 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-400">{start.error.message}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 sm:px-6">
        <FilterBar compact={compactFilters} />
        {filtered && !libraryEmpty && !compactFilters && (
          <p className="text-[12px] text-muted nz-text-in" key={pages.isLoading ? 'l' : pages.total} aria-live="polite">
            {pages.isLoading ? 'Buscando…' : `${formatCount(pages.total, 'resultado', 'resultados')}`}
          </p>
        )}
      </div>

      <div className="nz-table-shell mx-2 mb-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] sm:mx-3 sm:mb-3">
        {pages.error ? (
          <LibraryState tone="error" icon={<CloudDownload size={26} />} title="No se pudo cargar la biblioteca" text={pages.error.message}
            action={{ label: 'Reintentar', onClick: () => void qc.invalidateQueries({ queryKey: ['tracks'] }) }} />
        ) : !hydrated || (pages.isLoading && !pages.isPlaceholder) ? (
          <LibraryState busy icon={<Loader2 size={24} className="animate-spin" />} title="Cargando biblioteca" text="Leyendo canciones guardadas…" />
        ) : libraryEmpty ? (
          <LibraryState
            busy={running}
            icon={<FolderPlus size={26} />}
            title={running ? 'Descubriendo canciones…' : s?.folders ? 'Aún no hay canciones' : 'Tu biblioteca está vacía'}
            text={
              running
                ? `${(job?.files_seen ?? 0).toLocaleString('es')} archivos encontrados hasta ahora.`
                : s?.folders
                  ? 'Pulsa Actualizar para sincronizar tus carpetas de Google Drive.'
                  : 'Conecta Google Drive y elige tus carpetas de música. Solo se leen metadatos; no se descarga el audio.'
            }
            action={!s?.folders ? { label: 'Elegir carpetas', onClick: onOpenSources } : undefined}
          />
        ) : pages.total === 0 && !pages.isFetching ? (
          <LibraryState icon={<SearchX size={26} />} title="Sin resultados" text={scope ? 'Ninguna canción de este grupo coincide con tus filtros.' : 'Ninguna canción coincide con la búsqueda y los filtros.'}
            action={{ label: 'Limpiar filtros', onClick: clear }} secondary={scope && onBack ? { label: `Volver a ${BACK_LABEL[scope.from]}`, onClick: () => onBack(scope.from) } : undefined} />
        ) : (
          <TrackTable collection={base} rows={pages.rows} total={pages.total} onRangeChange={onRangeChange} resetKey={resetKey} scrollTo={scrollTo}
            selectMode={selectMode} onExitSelect={() => setSelectMode(false)} onScrolledChange={setScrolled} />
        )}
      </div>
    </section>
  )
}
