import { warmTrack } from '../player/warm'
import * as D from '@radix-ui/react-dialog'
import { useInfiniteQuery } from '@tanstack/react-query'
import { CornerDownLeft, Music2, Play, Search, SearchX } from 'lucide-react'
import { motion } from 'motion/react'
import { useMotionPolicy } from '../../components/motion/useMotionPolicy'
import { indicator } from '../../lib/motion'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDebounced } from '../../hooks/useDebounced'
import { searchTracks } from '../../lib/api'
import { formatDuration } from '../../lib/format'
import { cn } from '../../lib/utils'
import type { Track } from '../../types/api'
import { TrackArtwork } from '../library/Artwork'
import { useLibraryStore } from '../library/libraryStore'
import { playFromCollection } from '../player/actions'
import { EnterScrim, EnterSurface } from '../../components/motion/surfaces'

const PAGE = 30
const SINGLE_CLICK_DELAY = 350

/** Normaliza como el backend (minúsculas, sin diacríticos) conservando el mapa de
 *  posiciones para resaltar sobre el texto original. */
function normalizeWithMap(text: string): { norm: string; map: number[] } {
  let norm = ''
  const map: number[] = []
  for (let i = 0; i < text.length; i++) {
    const n = text[i].normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    for (let j = 0; j < n.length; j++) {
      norm += n[j]
      map.push(i)
    }
  }
  return { norm, map }
}
const normalize = (t: string) => normalizeWithMap(t).norm

/** Resalta todas las apariciones de los términos (sin distinguir acentos ni mayúsculas). */
export function Highlight({ text, terms }: { text: string; terms: string[] }) {
  const parts = useMemo(() => {
    if (!text || !terms.length) return [{ t: text, hit: false }]
    const { norm, map } = normalizeWithMap(text)
    const marks = new Array<boolean>(text.length).fill(false)
    for (const term of terms) {
      if (!term) continue
      let from = 0
      for (;;) {
        const at = norm.indexOf(term, from)
        if (at < 0) break
        for (let k = at; k < at + term.length; k++) marks[map[k]] = true
        from = at + term.length
      }
    }
    const out: { t: string; hit: boolean }[] = []
    for (let i = 0; i < text.length; i++) {
      const last = out[out.length - 1]
      if (last && last.hit === marks[i]) last.t += text[i]
      else out.push({ t: text[i], hit: marks[i] })
    }
    return out
  }, [text, terms])
  return (
    <>
      {parts.map((p, i) => (p.hit ? <mark key={i} className="rounded-[3px] bg-accent-soft px-px text-accent">{p.t}</mark> : <Fragment key={i}>{p.t}</Fragment>))}
    </>
  )
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-grid min-w-5 place-items-center rounded-md border border-line bg-chip px-1.5 py-px font-sans text-[10.5px] text-muted shadow-[inset_0_-1px_0_var(--line)]">{children}</kbd>
}

/** Estado vacío / sin resultados / error con la identidad de la app (orbe + texto). */
function SearchState({ icon, title, text, tone }: { icon: React.ReactNode; title: string; text: string; tone?: 'error' }) {
  return <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
    <span className={cn('nz-state-orb mb-1 size-14 rounded-[20px]', tone === 'error' && 'nz-state-orb-error')} aria-hidden>{icon}</span>
    <p className="text-[15px] font-semibold tracking-[-0.01em]">{title}</p>
    <p className="max-w-sm text-label leading-relaxed text-muted">{text}</p>
  </div>
}

export function CommandPalette({ open, onOpenChange, initial, onLocate }: { open: boolean; onOpenChange: (v: boolean) => void; initial: string; onLocate: () => void }) {
  const [q, setQ] = useState(initial)
  const [active, setActive] = useState(0)
  const activeTransition = indicator(useMotionPolicy())
  const listRef = useRef<HTMLDivElement>(null)
  const locateTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelLocate = useCallback(() => {
    if (locateTimer.current !== null) clearTimeout(locateTimer.current)
    locateTimer.current = null
  }, [])
  // Un clic espera el posible doble clic. Otra consulta, el cierre o el desmontaje
  // invalidan la acción pendiente para que no se localice un resultado antiguo.
  useEffect(() => cancelLocate, [q, open, cancelLocate])
  const debounced = useDebounced(q.trim(), 180)
  const terms = useMemo(() => normalize(debounced).split(/\s+/).filter(Boolean).slice(0, 8), [debounced])
  const sorting = useLibraryStore((s) => s.table.sorting)
  const requestLocate = useLibraryStore((s) => s.requestLocate)
  const focusTrack = useLibraryStore((s) => s.focusTrack)


  const search = useInfiniteQuery({
    queryKey: ['global-search', debounced],
    enabled: open && debounced.length > 0,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => searchTracks(debounced, pageParam, PAGE, signal),
    getNextPageParam: (last) => (last.offset + last.items.length < last.total ? last.offset + last.items.length : undefined),
    staleTime: 10_000,
  })
  const items = useMemo(() => search.data?.pages.flatMap((p) => p.items) ?? [], [search.data])
  const total = search.data?.pages[0]?.total ?? 0
  // El resultado activo vuelve al primero cuando cambia la búsqueda (sin efectos).
  const [activeFor, setActiveFor] = useState(debounced)
  // Resultado destacado (teclado o ratón): su inicio se precarga para que Mayús+Intro o
  // doble clic empiecen al instante.
  const activeId = items[active]?.id
  useEffect(() => { if (activeId) warmTrack(activeId) }, [activeId])
  if (activeFor !== debounced) {
    setActiveFor(debounced)
    setActive(0)
  }

  const locate = (t: Track) => {
    cancelLocate()
    onOpenChange(false)
    onLocate()
    focusTrack(t.id)
    requestLocate(t.id) // solo localiza y selecciona: no reproduce ni toca la cola
  }
  const play = (t: Track) => {
    cancelLocate()
    onOpenChange(false)
    const sort = sorting[0] ?? { id: 'modified_utc', desc: true }
    // Contexto por defecto: la biblioteca completa en el orden de la tabla.
    void playFromCollection(t, { sort: sort.id, order: sort.desc ? 'desc' : 'asc' })
  }

  const move = (delta: number) => {
    if (!items.length) return
    const next = Math.max(0, Math.min(items.length - 1, active + delta))
    setActive(next)
    listRef.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.scrollIntoView({ block: 'nearest' })
    if (next >= items.length - 5 && search.hasNextPage && !search.isFetchingNextPage) void search.fetchNextPage()
  }

  return (
    <D.Root open={open} onOpenChange={(next) => {
      if (!next) cancelLocate()
      onOpenChange(next)
    }}>
      <D.Portal>
        <D.Overlay asChild><EnterScrim className="fixed inset-0 z-50 bg-[oklch(0.06_0.01_275/0.6)] backdrop-blur-[4px]" /></D.Overlay>
        <D.Content
          aria-describedby={undefined}
          asChild
          onKeyDown={(e) => {
            const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key]
            if (step) {
              e.preventDefault()
              move(step)
            } else if (e.key === 'Enter' && items[active]) {
              e.preventDefault()
              if (e.shiftKey || e.ctrlKey || e.metaKey) play(items[active])
              else locate(items[active])
            }
          }}
        >
        {/* Entra desde arriba (hacia donde mira la búsqueda); se cierra al instante. */}
        <EnterSurface kind="panel" axis="-y" className="nz-glass-strong nz-rim aurora-halo fixed left-1/2 top-[9vh] z-50 flex max-h-[78vh] w-[min(94vw,720px)] -translate-x-1/2 flex-col overflow-hidden rounded-[26px] text-fg outline-none max-sm:top-3">
          <D.Title className="sr-only">Buscar en la biblioteca</D.Title>
          <div className="relative flex items-center gap-3 px-4 sm:px-5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent shadow-[inset_0_1px_0_var(--rim-light)]" aria-hidden><Search size={17} strokeWidth={2.2} /></span>
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar canciones, artistas, álbumes, géneros o archivos…"
              aria-label="Buscar en toda la biblioteca"
              role="combobox"
              aria-expanded={items.length > 0}
              aria-controls="nz-search-results"
              aria-activedescendant={items[active] ? `nz-res-${items[active].id}` : undefined}
              className="nz-field-input h-[68px] min-w-0 flex-1 bg-transparent font-display text-[18px] font-medium tracking-[-0.01em] outline-none placeholder:font-normal placeholder:text-faint"
            />
            <D.Close className="shrink-0 rounded-lg border border-line bg-chip px-2 py-1 text-caption font-medium text-muted transition-colors duration-[var(--motion-feedback)] hover:border-line-strong hover:text-fg" aria-label="Cerrar búsqueda">
              Esc
            </D.Close>
            {/* Separador que se ilumina con el color ambiental; mientras busca, recorre una luz. */}
            <span aria-hidden className="absolute inset-x-0 bottom-0 h-px overflow-hidden bg-line">
              {search.isFetching && <span className="nz-search-scan absolute inset-y-0 w-1/3" />}
            </span>
          </div>
          <div
            ref={listRef}
            id="nz-search-results"
            role="listbox"
            aria-label="Resultados"
            className="nz-scroll min-h-0 flex-1 overflow-y-auto p-2 sm:p-2.5"
            onScroll={(e) => {
              const el = e.currentTarget
              if (el.scrollTop + el.clientHeight > el.scrollHeight - 200 && search.hasNextPage && !search.isFetchingNextPage) void search.fetchNextPage()
            }}
          >
            {!debounced ? (
              <SearchState icon={<Music2 size={22} />} title="Toda tu biblioteca, a un teclazo" text="Canciones, artistas, álbumes, géneros o nombres de archivo. Un clic localiza la canción en la tabla; doble clic o Mayús+Intro la reproduce." />
            ) : search.isError ? (
              <SearchState tone="error" icon={<SearchX size={22} />} title="No se pudo buscar" text={(search.error as Error).message} />
            ) : search.isPending ? (
              <div aria-busy className="flex flex-col gap-1 p-1">{[0, 1, 2, 3].map((i) => <div key={i} className="flex items-center gap-3 rounded-2xl px-2.5 py-2"><span className="nz-skel size-11 shrink-0 rounded-xl" /><span className="flex-1 space-y-1.5"><span className="nz-skel block h-3 w-2/5 rounded-full" /><span className="nz-skel block h-2.5 w-1/4 rounded-full" /></span></div>)}<span className="sr-only">Buscando…</span></div>
            ) : !items.length ? (
              <SearchState icon={<SearchX size={22} />} title={`Sin coincidencias para «${debounced}»`} text="Prueba con menos palabras o revisa la ortografía; no importan acentos ni mayúsculas." />
            ) : (
              <>
                <p className="flex items-center gap-2 px-3 pb-2 pt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-faint" aria-live="polite">
                  <span>Canciones</span><span aria-hidden className="h-px flex-1 bg-line" /><span className="normal-case tracking-normal">{total.toLocaleString('es')} {total === 1 ? 'coincidencia' : 'coincidencias'}</span>
                </p>
                {items.map((t, i) => (
                  <div
                    key={t.id}
                    id={`nz-res-${t.id}`}
                    data-index={i}
                    role="option"
                    aria-selected={i === active}
                    onMouseMove={() => i !== active && setActive(i)}
                    onClick={(e) => {
                      cancelLocate()
                      if (e.detail < 2) locateTimer.current = setTimeout(() => locate(t), SINGLE_CLICK_DELAY)
                    }}
                    onDoubleClick={() => play(t)}
                    className="group relative flex cursor-pointer items-center gap-3 rounded-2xl px-2.5 py-2"
                  >
                    {/* Un único resaltado compartido que se desliza entre resultados (no se anima cada fila). */}
                    {i === active && <motion.span layoutId="nz-search-active" transition={activeTransition} aria-hidden className="absolute inset-0 rounded-2xl bg-linear-to-r from-accent-soft to-chip shadow-[inset_0_1px_0_var(--rim-light),inset_3px_0_0_var(--accent)]" />}
                    <TrackArtwork track={t} size={44} className="nz-art-frame relative rounded-xl" />
                    <div className="relative min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium tracking-[-0.005em]"><Highlight text={t.title} terms={terms} /></p>
                      <p className="mt-0.5 truncate text-label text-muted">
                        <Highlight text={t.artist ?? 'Artista desconocido'} terms={terms} />
                        {t.album && <> · <Highlight text={t.album} terms={terms} /></>}
                        {t.genre && terms.some((x) => normalize(t.genre!).includes(x)) && <> · <Highlight text={t.genre} terms={terms} /></>}
                      </p>
                      {t.title_is_provisional ? null : terms.some((x) => normalize(t.filename).includes(x)) && !terms.every((x) => normalize(`${t.title} ${t.artist ?? ''} ${t.album ?? ''}`).includes(x)) && (
                        <p className="truncate text-caption text-faint">Archivo: <Highlight text={t.filename} terms={terms} /></p>
                      )}
                    </div>
                    {t.duration_ms != null && <span className="relative shrink-0 text-caption tabular-nums text-faint">{formatDuration(t.duration_ms)}</span>}
                    <button
                      className="nz-ctl-primary relative size-9 opacity-0 transition-opacity duration-[var(--motion-feedback)] group-hover:opacity-100 group-aria-selected:opacity-100 max-sm:opacity-100"
                      onClick={(e) => {
                        e.stopPropagation()
                        play(t)
                      }}
                      aria-label={`Reproducir ${t.title}`}
                      tabIndex={-1}
                    >
                      <Play size={14} className="translate-x-px" />
                    </button>
                  </div>
                ))}
                {search.isFetchingNextPage && <p className="py-2 text-center text-label text-faint">Cargando más…</p>}
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line bg-chip/40 px-4 py-2.5 text-caption text-faint max-sm:hidden sm:px-5">
            <span className="flex items-center gap-1.5"><Kbd>↑</Kbd><Kbd>↓</Kbd> navegar</span>
            <span className="flex items-center gap-1.5"><Kbd><CornerDownLeft size={11} /></Kbd> localizar en la tabla</span>
            <span className="flex items-center gap-1.5"><Kbd>Mayús</Kbd><Kbd><CornerDownLeft size={11} /></Kbd> o doble clic: reproducir</span>
            <span className="ml-auto flex items-center gap-1.5"><Kbd>Esc</Kbd> cerrar</span>
          </div>
        </EnterSurface>
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}
