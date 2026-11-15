import { useEditorStore } from '../editor/store'
import { coolTrack, warmTrack } from '../player/warm'
import {
  type ColumnDef,
  type Header,
  type RowSelectionState,
  type Updater,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDown, ArrowUp, Check, ChevronsUpDown, Disc3, ListChecks, ListEnd, ListPlus, ListRestart, ListStart, MoreHorizontal, Play, Sparkles, X } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuTrigger } from '../../components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../../components/ui/dropdown-menu'
import { formatDuration } from '../../lib/format'
import { TrackArtwork } from './Artwork'
import './library.css'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { cn } from '../../lib/utils'
import type { Track } from '../../types/api'
import { PINNED } from './columnMeta'
import { columns } from './columns'
import { useLibraryStore } from './libraryStore'
import { useEnrichmentActions, useEnrichmentJob } from '../enrichment/useEnrichment'
import { needsMetadata, usePrioritize } from '../enrichment/useAutoEnrichment'
import { ROW_HEIGHT, useSettingsStore } from '../settings/useSettingsStore'
import { usePlayerStore } from '../player/playerStore'
import { type CollectionQuery, type PlayMode, playFromCollection, playTracks } from '../player/actions'
import { isNarrow, useUiStore } from '../player/uiStore'
import type { EnrichRequest } from '../../types/api'


interface Props {
  /** Orden y filtros de la vista: base de la cola automática. */
  collection: CollectionQuery
  rows: Map<number, Track>
  total: number
  onRangeChange: (first: number, last: number) => void
  resetKey: string
  /** Localizar: desplazarse hasta el índice, seleccionar y resaltar la canción. */
  scrollTo?: { index: number; id: string; n: number } | null
  /** Móvil: modo «Seleccionar» (casillas y acciones masivas). Fuera de él, filas normales. */
  selectMode?: boolean
  onExitSelect?: () => void
  /** La tabla ya no está en su inicio (para compactar la cabecera). Sin escuchar «scroll». */
  onScrolledChange?: (scrolled: boolean) => void
}

// Ocultación temporal por anchura (tableta): de menor a mayor prioridad. Nunca se guarda.
const AUTO_HIDE = ['sample_rate_hz', 'bitrate_kbps', 'track_number', 'size_bytes', 'added_utc', 'availability', 'extension', 'year', 'genre', 'modified_utc']
const MOBILE_ROW_H = 64


function resolve<T>(u: Updater<T>, prev: T): T {
  return typeof u === 'function' ? (u as (p: T) => T)(prev) : u
}

const HEADER_H = 40 // altura de la cabecera fija (h-10)

export function TrackTable({ collection, rows, total, onRangeChange, resetKey, scrollTo, selectMode = false, onExitSelect, onScrolledChange }: Props) {
  const tablePrefs = useLibraryStore((s) => s.table)
  const setTable = useLibraryStore((s) => s.setTable)
  const focused = useLibraryStore((s) => s.focusedTrackId)
  const focusTrack = useLibraryStore((s) => s.focusTrack)
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const anchor = useRef<number | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const narrowScreen = useMediaQuery('(max-width: 767px)')
  const [shellWidth, setShellWidth] = useState(0)
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setShellWidth(Math.floor(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Lista de dos líneas en móvil y también cuando el CONTENEDOR es estrecho (tableta con el
  // lateral abierto): las columnas esenciales no caben y una tabla con scroll horizontal
  // escondería artista y álbum. Depende del ancho real, no del tamaño de pantalla.
  const mobile = narrowScreen || (shellWidth > 0 && shellWidth < 700)
  // Columnas que no caben en el ancho real (tableta): se ocultan solo en pantalla; las
  // preferencias guardadas no cambian (el manejador de cambios resuelve contra lo guardado).
  const autoHidden = useMemo(() => {
    if (!shellWidth || mobile) return {}
    const vis = tablePrefs.columnVisibility
    const sizeOf = (id: string) => tablePrefs.columnSizing[id] ?? (columns as ColumnDef<Track, unknown>[]).find((c) => (c.id ?? (c as { accessorKey?: string }).accessorKey) === id)?.size ?? 120
    let total = tablePrefs.columnOrder.filter((id) => vis[id] !== false).reduce((a, id) => a + sizeOf(id), 0)
    const hidden: Record<string, boolean> = {}
    for (const id of AUTO_HIDE) {
      if (total <= shellWidth) break
      if (vis[id] === false) continue
      hidden[id] = false
      total -= sizeOf(id)
    }
    return hidden
  }, [shellWidth, mobile, tablePrefs.columnVisibility, tablePrefs.columnSizing, tablePrefs.columnOrder])
  const playRef = useRef<(t: Track) => void>(() => {})
  const sentinelRef = useRef<HTMLDivElement>(null)
  const scrolledRef = useRef(onScrolledChange)
  useEffect(() => { scrolledRef.current = onScrolledChange }, [onScrolledChange])
  useEffect(() => {
    const el = sentinelRef.current, root = scrollRef.current
    if (!el || !root || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => scrolledRef.current?.(!e.isIntersecting), { root, threshold: 0 })
    io.observe(el)
    return () => { io.disconnect(); scrolledRef.current?.(false) }
  }, [])

  // Al cambiar búsqueda/filtros/orden: volver arriba y limpiar selección.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
    setRowSelection({})
    anchor.current = null
  }, [resetKey])

  // Filas "densas" para TanStack Table: solo las cargadas (las demás se pintan como esqueleto).
  const loaded = useMemo(() => [...rows.entries()].sort((a, b) => a[0] - b[0]), [rows])
  const data = useMemo(() => loaded.map(([, t]) => t), [loaded])

  const table = useReactTable({
    data,
    columns: columns as ColumnDef<Track, unknown>[],
    getRowId: (t) => t.id,
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    enableMultiSort: false,
    enableSortingRemoval: false,
    columnResizeMode: 'onChange',
    state: {
      sorting: tablePrefs.sorting,
      columnVisibility: { ...tablePrefs.columnVisibility, ...autoHidden },
      columnOrder: tablePrefs.columnOrder,
      columnSizing: tablePrefs.columnSizing,
      rowSelection,
    },
    onSortingChange: (u) => setTable({ sorting: resolve(u, tablePrefs.sorting) }),
    onColumnVisibilityChange: (u) => setTable({ columnVisibility: resolve(u, tablePrefs.columnVisibility) }),
    onColumnOrderChange: (u) => setTable({ columnOrder: resolve(u, tablePrefs.columnOrder) }),
    onColumnSizingChange: (u) => setTable({ columnSizing: resolve(u, tablePrefs.columnSizing) }),
    onRowSelectionChange: setRowSelection,
    meta: { onPlay: (t: Track) => playRef.current(t) },
  })

  const densityHeight = ROW_HEIGHT[useSettingsStore((s) => s.density)]
  const rowHeight = mobile ? MOBILE_ROW_H : densityHeight
  const headerH = mobile ? 0 : HEADER_H
  const virtualizer = useVirtualizer({
    count: total,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
    initialRect: { width: 1200, height: 800 },
  })
  const items = virtualizer.getVirtualItems()
  const first = items[0]?.index ?? 0
  const last = items[items.length - 1]?.index ?? 0
  useEffect(() => onRangeChange(first, last), [first, last, onRangeChange])
  useEffect(() => virtualizer.measure(), [rowHeight, virtualizer])

  // Localización: se desplaza la lista virtual (las páginas se cargan solas al entrar en
  // el rango) y, cuando la fila está cargada, se selecciona y resalta.
  const [pendingLocate, setPendingLocate] = useState<{ index: number; id: string } | null>(null)
  const [flash, setFlash] = useState<{ id: string } | null>(null)
  useEffect(() => {
    if (!scrollTo || !scrollRef.current) return
    // Filas de altura fija: desplazamiento exacto sin depender del DOM de filas aún no montadas.
    const el = scrollRef.current
    const index = Math.min(scrollTo.index, Math.max(0, total - 1))
    el.scrollTo({ top: Math.max(0, headerH + index * rowHeight - ((el.clientHeight || 800) - rowHeight) / 2) })
    setPendingLocate({ index: scrollTo.index, id: scrollTo.id })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollTo?.n, scrollTo?.index])
  useEffect(() => {
    if (!pendingLocate) return
    const at = rows.get(pendingLocate.index)?.id === pendingLocate.id ? pendingLocate.index : [...rows.entries()].find(([, t]) => t.id === pendingLocate.id)?.[0]
    if (at === undefined) return
    setRowSelection({ [pendingLocate.id]: true })
    anchor.current = at
    focusTrack(pendingLocate.id)
    setFlash({ id: pendingLocate.id })
    setPendingLocate(null)
  }, [rows, pendingLocate, focusTrack])
  // El temporizador pertenece al resaltado, no a la petición que acabamos de consumir.
  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 2400)
    return () => clearTimeout(t)
  }, [flash])

  // Prioridad alta para lo que está en pantalla (sin el margen de overscan): se envía con
  // debounce al dejar de desplazarse; lo que deja de verse vuelve a prioridad baja.
  const visibleIds = useMemo(() => {
    const el = scrollRef.current
    const top = el?.scrollTop ?? 0
    const bottom = top + (el?.clientHeight || 800)
    const ids: string[] = []
    for (const vi of items) {
      if (vi.end < top || vi.start > bottom) continue
      const t = rows.get(vi.index)
      if (t && needsMetadata(t)) ids.push(t.id)
    }
    return ids
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, last, rows])
  usePrioritize(visibleIds, { visible: true })

  const { start: startEnrich } = useEnrichmentActions()
  const enrichRunning = useEnrichmentJob().data?.status === 'running'
  const selectionRef = useRef(rowSelection)
  selectionRef.current = rowSelection
  const onEnrich = useCallback(
    (track: Track, scope: 'one' | 'selected' | 'album') => {
      let body: EnrichRequest
      if (scope === 'selected') body = { track_ids: Object.keys(selectionRef.current) }
      else if (scope === 'album' && track.album) body = { album: { album: track.album, album_artist: track.album_artist } }
      else if (scope === 'album' && track.parent_external_id) body = { folder_parent_id: track.parent_external_id }
      else body = { track_ids: [track.id] }
      startEnrich.mutate(body)
    },
    [startEnrich],
  )

  const rowModel = table.getRowModel().rowsById
  const headers = table.getHeaderGroups()[0].headers
  const width = table.getTotalSize()
  const selectedCount = Object.keys(rowSelection).length

  // Cola: las acciones solo AÑADEN o reproducen; la única que sustituye la cola es
  // «Reemplazar la cola», siempre explícita. Filtrar, buscar u ordenar no la toca.
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const collectionRef = useRef(collection)
  collectionRef.current = collection
  const onPlay = useCallback((track: Track, mode: PlayMode | 'collection') => {
    const loaded = [...rowsRef.current.entries()].sort((a, b) => a[0] - b[0]).map(([, t]) => t)
    // Doble clic / «Reproducir»: cola automática con toda la colección de esta vista.
    if (mode === 'collection') return void playFromCollection(track, collectionRef.current, loaded.slice(0, 400))
    const sel = selectionRef.current
    const many = sel[track.id] && Object.keys(sel).length > 1
    playTracks(mode, many ? loaded.filter((t) => sel[t.id]) : [track], track.id)
  }, [])
  useEffect(() => { playRef.current = (t) => t.availability === 'available' && onPlay(t, 'collection') }, [onPlay])
  const toggleOne = useCallback((track: Track) => setRowSelection((s) => {
    const n = { ...s }
    if (n[track.id]) delete n[track.id]
    else n[track.id] = true
    return n
  }), [])
  const setDetailsDrawer = useUiStore((s) => s.setDetailsDrawer)
  const currentId = usePlayerStore((s) => s.current()?.id ?? null)
  const playing = usePlayerStore((s) => s.status === 'playing')

  const onRowClick = useCallback(
    (e: React.MouseEvent, track: Track, index: number) => {
      focusTrack(track.id)
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey && isNarrow()) setDetailsDrawer(true) // móvil/tableta: detalles en drawer
      if (e.shiftKey && anchor.current !== null) {
        const [a, b] = [Math.min(anchor.current, index), Math.max(anchor.current, index)]
        const next: RowSelectionState = e.ctrlKey || e.metaKey ? { ...rowSelection } : {}
        for (let i = a; i <= b; i++) {
          const t = rows.get(i)
          if (t) next[t.id] = true
        }
        setRowSelection(next)
        return
      }
      anchor.current = index
      if (e.ctrlKey || e.metaKey) {
        setRowSelection((s) => {
          const n = { ...s }
          if (n[track.id]) delete n[track.id]
          else n[track.id] = true
          return n
        })
      } else setRowSelection({ [track.id]: true })
    },
    [focusTrack, rowSelection, rows, setDetailsDrawer],
  )

  // Acciones masivas: usan exactamente la misma lógica de cola que el menú contextual.
  const bulk = (mode: PlayMode) => {
    const loadedRows = [...rowsRef.current.entries()].sort((a, b) => a[0] - b[0]).map(([, t]) => t)
    const chosen = loadedRows.filter((t) => selectionRef.current[t.id] && t.availability === 'available')
    if (chosen.length) playTracks(mode, chosen, chosen[0].id)
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} className={cn("nz-scroll nz-table-scroll min-h-0 flex-1 overflow-auto", mobile && "nz-table-scroll-flat")} role="grid" aria-rowcount={total + (mobile ? 0 : 1)} aria-label="Canciones" aria-multiselectable>
        <div style={{ width: mobile ? '100%' : width, minWidth: '100%' }}>
          <div ref={sentinelRef} aria-hidden style={{ height: 1, marginBottom: -1 }} />
          {!mobile && <div role="row" className="nz-table-head sticky top-0 z-10 flex h-10 items-stretch" aria-rowindex={1}>
            {headers.map((h) => (
              <HeaderCell key={h.id} header={h} />
            ))}
          </div>}
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {items.map((vi) => {
              const track = rows.get(vi.index)
              const style = { transform: `translateY(${vi.start}px)`, height: rowHeight }
              if (!track) return <SkeletonRow key={`s${vi.index}`} style={style} width={mobile ? '100%' : width} index={vi.index} mobile={mobile} />
              const row = rowModel[track.id]
              if (!row) return <SkeletonRow key={`s${vi.index}`} style={style} width={mobile ? '100%' : width} index={vi.index} mobile={mobile} />
              if (mobile) return (
                <MobileRow key={track.id} track={track} index={vi.index} style={style} selected={row.getIsSelected()} selectMode={selectMode} selectedCount={selectedCount}
                  isCurrent={currentId === track.id} playing={playing} flash={flash?.id === track.id} enrichBusy={enrichRunning}
                  onClick={onRowClick} onToggle={toggleOne} onFocusTrack={focusTrack} onEnrich={onEnrich} onPlay={onPlay} />
              )
              return (
                <TrackRow
                  key={track.id}
                  track={track}
                  index={vi.index}
                  style={style}
                  selected={row.getIsSelected()}
                  focused={focused === track.id}
                  selectedCount={selectedCount}
                  onClick={onRowClick}
                  onFocusTrack={focusTrack}
                  onEnrich={onEnrich}
                  onPlay={onPlay}
                  isCurrent={currentId === track.id}
                  flash={flash?.id === track.id}
                  playing={playing}
                  enrichBusy={enrichRunning}
                  cells={row.getVisibleCells().map((c) => (
                    <div
                      key={c.id}
                      role="gridcell"
                      className={cn('flex min-w-0 items-center truncate px-3', c.column.columnDef.meta?.align === 'right' && 'justify-end')}
                      style={{ width: c.column.getSize() }}
                    >
                      {flexRender(c.column.columnDef.cell, c.getContext())}
                    </div>
                  ))}
                />
              )
            })}
          </div>
        </div>
      </div>
      {(selectedCount > 1 || (selectMode && selectedCount > 0)) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3">
          <div className="nz-glass-strong nz-rim pointer-events-auto flex max-w-full items-center gap-1 rounded-full py-1 pl-4 pr-1 text-[12px]" role="toolbar" aria-label="Acciones de la selección">
            <span className="mr-1 whitespace-nowrap">
              <strong className="font-semibold">{selectedCount.toLocaleString('es')}</strong> {selectedCount === 1 ? 'seleccionada' : 'seleccionadas'}
            </span>
            <BulkButton label="Reproducir" icon={<Play size={14} />} onClick={() => bulk('replace')} />
            <BulkButton label="A continuación" icon={<ListPlus size={14} />} onClick={() => bulk('next')} />
            <BulkButton label="Al final" icon={<ListEnd size={14} />} onClick={() => bulk('end')} />
            <button className="nz-ctl size-8" aria-label="Limpiar selección" title="Limpiar selección" onClick={() => { setRowSelection({}); onExitSelect?.() }}><X size={15} /></button>
          </div>
        </div>
      )}
    </div>
  )
}

function HeaderCell({ header }: { header: Header<Track, unknown> }) {
  const column = header.column
  const sorted = column.getIsSorted()
  const canSort = column.getCanSort()
  const draggable = !PINNED.has(column.id)
  const setTable = useLibraryStore((s) => s.setTable)
  const order = useLibraryStore((s) => s.table.columnOrder)
  const [over, setOver] = useState(false)
  const label = typeof column.columnDef.header === 'string' ? column.columnDef.header : null
  return (
    <div
      role="columnheader"
      aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
      className={cn('group relative flex select-none items-center px-3 text-[11px] font-medium uppercase tracking-wider text-faint', over && 'bg-accent-soft')}
      style={{ width: header.getSize() }}
      draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData('text/nz-column', column.id)}
      onDragOver={(e) => {
        if (draggable && e.dataTransfer.types.includes('text/nz-column')) {
          e.preventDefault()
          setOver(true)
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const from = e.dataTransfer.getData('text/nz-column')
        if (!from || from === column.id || PINNED.has(from)) return
        const next = order.filter((c) => c !== from)
        next.splice(next.indexOf(column.id), 0, from)
        setTable({ columnOrder: next })
      }}
    >
      {header.isPlaceholder ? null : canSort && label ? (
        <button
          className={cn('flex min-w-0 items-center gap-1 uppercase tracking-wider hover:text-fg', sorted && 'text-fg', column.columnDef.meta?.align === 'right' && 'ml-auto')}
          onClick={column.getToggleSortingHandler()}
          aria-label={`${label}: ordenar`}
          title={`Ordenar por ${label.toLowerCase()}`}
        >
          <span className="truncate">{label}</span>
          {sorted === 'asc' ? <ArrowUp size={12} className="text-accent" /> : sorted === 'desc' ? <ArrowDown size={12} className="text-accent" /> : <ChevronsUpDown size={11} className="opacity-0 group-hover:opacity-60" />}
        </button>
      ) : (
        flexRender(column.columnDef.header, header.getContext())
      )}
      {column.getCanResize() && (
        <div
          role="separator"
          aria-label={`Redimensionar ${label ?? column.id}`}
          onMouseDown={header.getResizeHandler()}
          onTouchStart={header.getResizeHandler()}
          onDoubleClick={() => column.resetSize()}
          className={cn('absolute right-0 top-1.5 bottom-1.5 w-1 cursor-col-resize rounded bg-line opacity-0 transition-opacity group-hover:opacity-100', column.getIsResizing() && 'bg-accent opacity-100')}
        />
      )}
    </div>
  )
}

interface RowProps {
  track: Track
  index: number
  style: React.CSSProperties
  selected: boolean
  focused: boolean
  selectedCount: number
  cells: React.ReactNode
  onClick: (e: React.MouseEvent, t: Track, i: number) => void
  onFocusTrack: (id: string) => void
  onEnrich: (t: Track, scope: 'one' | 'selected' | 'album') => void
  onPlay: (t: Track, mode: PlayMode | 'collection') => void
  isCurrent: boolean
  flash?: boolean
  playing: boolean
  enrichBusy: boolean
}


type MenuKit = { Item: typeof ContextMenuItem | typeof DropdownMenuItem; Label: typeof ContextMenuLabel | typeof DropdownMenuLabel; Separator: typeof ContextMenuSeparator | typeof DropdownMenuSeparator }
const CONTEXT_KIT: MenuKit = { Item: ContextMenuItem, Label: ContextMenuLabel, Separator: ContextMenuSeparator }
const DROPDOWN_KIT: MenuKit = { Item: DropdownMenuItem, Label: DropdownMenuLabel, Separator: DropdownMenuSeparator }

/** Acciones de una fila: las MISMAS en el menú contextual (clic derecho) y en «⋯»
 *  (táctil y teclado). Una sola definición; ninguna lógica de cola duplicada. */
function RowMenuItems({ kit, track, selected, selectedCount, onFocusTrack, onEnrich, onPlay, enrichBusy }: { kit: MenuKit } & Pick<RowProps, 'track' | 'selected' | 'selectedCount' | 'onFocusTrack' | 'onEnrich' | 'onPlay' | 'enrichBusy'>) {
  const { Item, Label, Separator } = kit
  const many = selected && selectedCount > 1
  const off = track.availability !== 'available'
  const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => {})
  return <>
    <Label>{many ? `${selectedCount} canciones` : track.title}</Label>
    <Item disabled={off} onSelect={() => onPlay(track, 'collection')}>
      <span className="flex items-center gap-2"><Play size={13} /> Reproducir (cola con esta vista)</span>
      <span className="text-[10px] text-faint">doble clic</span>
    </Item>
    <Item disabled={off} onSelect={() => onPlay(track, 'now')}><span className="flex items-center gap-2"><ListStart size={13} /> Reproducir ahora (sin cambiar la cola)</span></Item>
    <Item disabled={off} onSelect={() => onPlay(track, 'next')}><span className="flex items-center gap-2"><ListPlus size={13} /> Reproducir a continuación</span></Item>
    <Item disabled={off} onSelect={() => onPlay(track, 'end')}><span className="flex items-center gap-2"><ListEnd size={13} /> Añadir al final de la cola</span></Item>
    <Item disabled={off} onSelect={() => onPlay(track, 'replace')}><span className="flex items-center gap-2"><ListRestart size={13} /> {many ? 'Reemplazar la cola con la selección' : 'Reemplazar la cola con esta canción'}</span></Item>
    <Separator />
    <Item onSelect={() => onFocusTrack(track.id)}>Ver detalles</Item>
    <Item disabled={off} onSelect={() => useEditorStore.getState().open(track)}>Editar canción…</Item>
    <Item onSelect={() => copy(track.title)}>Copiar título</Item>
    <Item onSelect={() => copy(track.filename)}>Copiar nombre de archivo</Item>
    <Separator />
    <Label>Información de Google Drive</Label>
    <Item disabled={enrichBusy} onSelect={() => onEnrich(track, 'one')}><span className="flex items-center gap-2"><Sparkles size={13} /> Obtener información de esta canción</span></Item>
    {many && <Item disabled={enrichBusy} onSelect={() => onEnrich(track, 'selected')}><span className="flex items-center gap-2"><ListChecks size={13} /> Obtener información de las {selectedCount} seleccionadas</span></Item>}
    {(track.album || track.parent_external_id) && <Item disabled={enrichBusy} onSelect={() => onEnrich(track, 'album')}><span className="flex items-center gap-2"><Disc3 size={13} /> {track.album ? `Obtener información del álbum «${track.album}»` : 'Obtener información de su carpeta'}</span></Item>}
  </>
}

/** «⋯»: el mismo menú en un desplegable (no hay clic derecho en táctil). */
function RowMore(props: Pick<RowProps, 'track' | 'selected' | 'selectedCount' | 'onFocusTrack' | 'onEnrich' | 'onPlay' | 'enrichBusy'>) {
  return <DropdownMenu>
    <DropdownMenuTrigger className="nz-ctl size-8" aria-label={`Más acciones para ${props.track.title}`} title="Más acciones" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <MoreHorizontal size={16} />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-72"><RowMenuItems kit={DROPDOWN_KIT} {...props} /></DropdownMenuContent>
  </DropdownMenu>
}

const stop = (e: React.SyntheticEvent) => e.stopPropagation()

const TrackRow = memo(function TrackRow({ track, index, style, selected, focused, selectedCount, cells, onClick, onFocusTrack, onEnrich, onPlay, isCurrent, flash, playing, enrichBusy }: RowProps) {
  const menu = { track, selected, selectedCount, onFocusTrack, onEnrich, onPlay, enrichBusy }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="row"
          aria-rowindex={index + 2}
          aria-selected={selected}
          data-state={selected ? 'selected' : undefined}
          onClick={(e) => { if (track.availability === 'available') warmTrack(track.id, true); onClick(e, track, index) }}
          onPointerEnter={() => track.availability === 'available' && warmTrack(track.id)}
          onPointerLeave={coolTrack}
          onDoubleClick={() => track.availability === 'available' && onPlay(track, 'collection')}
          data-current={isCurrent || undefined}
          data-playing={(isCurrent && playing) || undefined}
          data-flash={flash || undefined}
          onContextMenu={() => !selected && onFocusTrack(track.id)}
          className={cn(
            'nz-row absolute left-0 top-0 flex w-full cursor-default items-center border-b border-line/50 text-[13px] text-muted',
            focused && 'shadow-[inset_3px_0_0_var(--accent)]',
          )}
          style={style}
        >
          {cells}
          {/* Acciones rápidas: pegadas al borde visible; solo opacity en hover/foco. */}
          <div role="gridcell" className="nz-row-actions sticky right-0 ml-auto pr-2 pl-1" onClick={stop} onDoubleClick={stop}>
            <button className="nz-ctl size-8" disabled={track.availability !== 'available'} aria-label={`Reproducir a continuación: ${track.title}`} title="Reproducir a continuación" onClick={() => onPlay(track, 'next')}><ListPlus size={15} /></button>
            <RowMore {...menu} />
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent><RowMenuItems kit={CONTEXT_KIT} {...menu} /></ContextMenuContent>
    </ContextMenu>
  )
})

/** Móvil: lista de dos líneas (portada · título / artista · álbum · duración · ⋯).
 *  Misma rejilla virtualizada y mismas acciones; en modo «Seleccionar», casillas. */
const MobileRow = memo(function MobileRow({ track, index, style, selected, selectMode, selectedCount, isCurrent, playing, flash, enrichBusy, onClick, onToggle, onFocusTrack, onEnrich, onPlay }: Omit<RowProps, 'cells' | 'focused'> & { selectMode: boolean; onToggle: (t: Track) => void }) {
  const sub = [track.artist ?? 'Artista desconocido', track.album].filter(Boolean).join(' · ')
  const available = track.availability === 'available'
  return (
    <div
      role="row"
      aria-rowindex={index + 1}
      aria-selected={selected}
      data-state={selected ? 'selected' : undefined}
      data-current={isCurrent || undefined}
      data-flash={flash || undefined}
      className={cn('nz-row nz-mrow absolute left-0 top-0 w-full border-b border-line/50', !selectMode && 'nz-mrow-noselect')}
      style={style}
      onClick={(e) => { if (available) warmTrack(track.id, true); return selectMode ? onToggle(track) : onClick(e, track, index) }}
      onPointerDown={() => available && warmTrack(track.id, true)}
      onDoubleClick={() => !selectMode && available && onPlay(track, 'collection')}
    >
      {selectMode ? (
        <div role="gridcell"><span className={cn('grid size-5 place-items-center rounded-md border', selected ? 'border-accent bg-accent text-accent-fg' : 'border-line-strong')} aria-hidden>{selected && <Check size={13} />}</span></div>
      ) : <div role="gridcell" aria-hidden className="w-0" />}
      <div role="gridcell" className="relative rounded-lg">
        <TrackArtwork track={track} size={44} />
        {!selectMode && <button className="nz-row-play rounded-lg" disabled={!available} aria-label={`Reproducir ${track.title}`} onClick={(e) => { e.stopPropagation(); onPlay(track, 'collection') }}><Play size={16} fill="currentColor" /></button>}
      </div>
      <div role="gridcell" className="min-w-0">
        <p className={cn('nz-mrow-title truncate', isCurrent ? 'text-accent' : available ? 'text-fg' : 'text-muted')}>{isCurrent && <span className="sr-only">{playing ? 'Reproduciendo: ' : 'Canción actual: '}</span>}{track.title}</p>
        <p className="nz-mrow-sub truncate">{sub}</p>
      </div>
      <div role="gridcell" className="nz-mrow-time">{track.duration_ms ? formatDuration(track.duration_ms) : ''}</div>
      <div role="gridcell" onClick={stop}>{!selectMode && <RowMore track={track} selected={selected} selectedCount={selectedCount} onFocusTrack={onFocusTrack} onEnrich={onEnrich} onPlay={onPlay} enrichBusy={enrichBusy} />}</div>
    </div>
  )
})

function BulkButton({ label, icon, onClick }: { label: string; icon: React.ReactNode; onClick: () => void }) {
  return <button className="nz-ctl h-8 gap-1.5 px-2.5 text-[12px] text-fg" style={{ display: 'inline-flex' }} onClick={onClick} aria-label={`${label} la selección`}>{icon}<span className="max-sm:sr-only">{label}</span></button>
}

/** Esqueleto con la forma real de la fila (portada, dos líneas, duración) y un brillo suave. */
function SkeletonRow({ style, width, index, mobile }: { style: React.CSSProperties; width: number | string; index: number; mobile?: boolean }) {
  return (
    <div role="row" aria-rowindex={index + 2} aria-busy className="absolute left-0 top-0 flex items-center gap-3 border-b border-line/40 px-3" style={{ ...style, width }}>
      <div className={cn('nz-skel shrink-0 rounded-lg', mobile ? 'size-11' : 'ml-10 size-9')} />
      <div className="grid min-w-0 flex-1 gap-1.5"><div className="nz-skel h-3 w-[min(56%,260px)] rounded" /><div className="nz-skel h-2.5 w-[min(36%,170px)] rounded" /></div>
      <div className="nz-skel h-2.5 w-9 rounded" />
    </div>
  )
}
