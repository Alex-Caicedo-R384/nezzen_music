import { AnimatePresence, motion } from 'motion/react'
import { useMotionPolicy } from '../../components/motion/useMotionPolicy'
import { presence } from '../../lib/motion'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Check, ChevronDown, ListFilter, Search, SlidersHorizontal, X } from 'lucide-react'
import { useState } from 'react'
import { Drawer } from '../../components/ui/drawer'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../../components/ui/dropdown-menu'
import { useDebounced } from '../../hooks/useDebounced'
import { fetchFilterOptions, fetchFilterValues } from '../../lib/api'
import { AVAILABILITY_LABEL, LYRICS_LABEL, METADATA_LABEL } from '../../lib/format'
import { cn } from '../../lib/utils'
import { activeFilterCount, useLibraryStore } from './libraryStore'

const chip = 'flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12px] transition-colors'
const chipIdle = 'border-line bg-[var(--chip)] text-muted shadow-[inset_0_1px_0_var(--rim-light)] hover:border-line-strong hover:text-fg data-[state=open]:border-line-strong'
const chipOn = 'border-accent/50 bg-accent-soft text-fg shadow-[inset_0_1px_0_var(--rim-light)]'

function MultiChip({ label, field, options }: { label: string; field: 'formats' | 'availability' | 'metadata' | 'lyrics'; options: { value: string; label: string; count?: number }[] }) {
  const selected = useLibraryStore((s) => s.filters[field])
  const setFilter = useLibraryStore((s) => s.setFilter)
  const toggle = (v: string) => setFilter(field, selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v])
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(chip, selected.length ? chipOn : chipIdle)}>
        {label}
        {selected.length > 0 && <span className="rounded-full bg-accent px-1.5 text-[10px] font-semibold text-accent-fg">{selected.length}</span>}
        <ChevronDown size={12} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {options.length === 0 && <p className="px-2.5 py-1.5 text-faint">Sin valores todavía</p>}
        {options.map((o) => (
          <DropdownMenuCheckboxItem key={o.value} checked={selected.includes(o.value)} onCheckedChange={() => toggle(o.value)} onSelect={(e) => e.preventDefault()}>
            <span className="flex-1">{o.label}</span>
            {o.count != null && <span className="text-[11px] tabular-nums text-faint">{o.count.toLocaleString('es')}</span>}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const FIELD_LABEL = { artist: 'artistas', album: 'álbumes', genre: 'géneros' } as const

/** Valor de artista/álbum/género con búsqueda y paginación en el servidor: encuentra
 *  cualquier valor de bibliotecas grandes (sin el tope fijo de 500 opciones). */
function ValueChip({ label, field }: { label: string; field: 'artist' | 'album' | 'genre' }) {
  const selected = useLibraryStore((s) => s.filters[field])
  const setFilter = useLibraryStore((s) => s.setFilter)
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const dq = useDebounced(q.trim(), 200)
  const values = useInfiniteQuery({
    queryKey: ['filter-values', field, dq],
    queryFn: ({ pageParam, signal }) => fetchFilterValues(field, dq, pageParam, 50, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.offset + last.items.length < last.total ? last.offset + last.items.length : undefined),
    enabled: open,
    staleTime: 30_000,
  })
  const items = values.data?.pages.flatMap((p) => p.items) ?? []
  const total = values.data?.pages[0]?.total ?? 0
  return (
    <DropdownMenu open={open} onOpenChange={(v) => { setOpen(v); if (!v) setQ('') }}>
      <DropdownMenuTrigger className={cn(chip, 'max-w-56', selected.length ? chipOn : chipIdle)} aria-label={`${label}: ${selected.length ? `${selected.length} seleccionados` : 'todos'}`}>
        <span className="truncate">{selected.length ? <><span className="text-muted">{label}:</span> {selected.length === 1 ? selected[0] : `${selected.length} seleccionados`}</> : label}</span>
        {selected.length > 0 && <span className="rounded-full bg-accent px-1.5 text-[10px] font-semibold text-accent-fg">{selected.length}</span>}
        <ChevronDown size={12} className="shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[min(92vw,300px)] p-1.5">
        <label className="nz-search-field mx-0.5 mb-1.5 h-8" onKeyDown={(e) => { if (e.key !== 'Escape' && e.key !== 'ArrowDown') e.stopPropagation() }}>
          <Search size={13} aria-hidden />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Buscar ${FIELD_LABEL[field]}`} aria-label={`Buscar ${FIELD_LABEL[field]}`} />
        </label>
        <DropdownMenuItem onSelect={() => setFilter(field, [])}>
          <span>Todos los {FIELD_LABEL[field]}</span>{!selected.length && <Check size={13} className="text-accent" />}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <div className="nz-scroll max-h-72 overflow-y-auto" role="group" aria-label={label} aria-busy={values.isFetching || undefined}>
          {values.isPending && open && <p className="px-2.5 py-2 text-[12px] text-faint">Buscando…</p>}
          {values.isError && <p className="px-2.5 py-2 text-[12px] text-red-400">No se pudieron cargar los valores.</p>}
          {!values.isPending && !values.isError && items.length === 0 && <p className="px-2.5 py-2 text-[12px] text-faint">{dq ? `Sin coincidencias para «${dq}»` : 'Sin valores todavía'}</p>}
          {items.map((v) => (
            <DropdownMenuCheckboxItem
              key={v.value}
              checked={selected.includes(v.value)}
              onCheckedChange={(checked) => {
                const current = useLibraryStore.getState().filters[field]
                setFilter(field, checked ? [...current, v.value] : current.filter((item) => item !== v.value))
              }}
              onSelect={(e) => e.preventDefault()}
            >
              <span className="min-w-0 flex-1 truncate">{v.value}</span>
              <span className="text-[11px] tabular-nums text-faint">{v.count.toLocaleString('es')}</span>
            </DropdownMenuCheckboxItem>
          ))}
          {values.hasNextPage && (
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); void values.fetchNextPage() }} disabled={values.isFetchingNextPage}>
              <span className="text-accent">{values.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}</span>
            </DropdownMenuItem>
          )}
        </div>
        {total > 0 && <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-faint" aria-live="polite">{items.length.toLocaleString('es')} de {total.toLocaleString('es')}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function RangeInputs() {
  const f = useLibraryStore((s) => s.filters)
  const setFilter = useLibraryStore((s) => s.setFilter)
  const active = f.modifiedFrom || f.modifiedTo || f.durationMin || f.durationMax
  const input = 'h-8 rounded-lg border border-line bg-hover px-2 text-[12px] text-fg outline-none focus:border-accent'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(chip, active ? chipOn : chipIdle)}>
        <SlidersHorizontal size={13} /> Fecha y duración
        <ChevronDown size={12} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72 p-3" onKeyDown={(e) => e.stopPropagation()}>
        <fieldset className="mb-3">
          <legend className="mb-1.5 text-[11px] uppercase tracking-wider text-faint">Fecha de modificación</legend>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-[11px] text-muted">Desde<input type="date" aria-label="Modificado desde" className={input} value={f.modifiedFrom} onChange={(e) => setFilter('modifiedFrom', e.target.value)} /></label>
            <label className="grid gap-1 text-[11px] text-muted">Hasta<input type="date" aria-label="Modificado hasta" className={input} value={f.modifiedTo} onChange={(e) => setFilter('modifiedTo', e.target.value)} /></label>
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-[11px] uppercase tracking-wider text-faint">Duración (minutos)</legend>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-[11px] text-muted">Mínimo<input type="number" min={0} step={0.5} aria-label="Duración mínima" className={input} value={f.durationMin} onChange={(e) => setFilter('durationMin', e.target.value)} /></label>
            <label className="grid gap-1 text-[11px] text-muted">Máximo<input type="number" min={0} step={0.5} aria-label="Duración máxima" className={input} value={f.durationMax} onChange={(e) => setFilter('durationMax', e.target.value)} /></label>
          </div>
          <p className="mt-2 text-[11px] text-faint">La duración se conocerá tras leer los metadatos (Entrega C); hasta entonces este filtro excluye canciones sin duración.</p>
        </fieldset>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function FilterChips({ stacked }: { stacked?: boolean }) {
  const { data } = useQuery({ queryKey: ['filter-options'], queryFn: ({ signal }) => fetchFilterOptions(signal), staleTime: 30_000 })
  const fmt = (data?.formats ?? []).map((o) => ({ value: o.value, label: o.value.toUpperCase(), count: o.count }))
  const av = (data?.availability ?? []).map((o) => ({ value: o.value, label: AVAILABILITY_LABEL[o.value] ?? o.value, count: o.count }))
  const md = (data?.metadata ?? []).map((o) => ({ value: o.value, label: METADATA_LABEL[o.value] ?? o.value, count: o.count }))
  const ly = (data?.lyrics ?? []).map((o) => ({ value: o.value, label: LYRICS_LABEL[o.value] ?? o.value, count: o.count }))
  return <div className={cn('flex gap-2', stacked ? 'flex-col items-stretch [&>*]:w-full [&>*]:justify-between' : 'flex-wrap items-center')}>
    <ValueChip label="Artista" field="artist" />
    <ValueChip label="Álbum" field="album" />
    <ValueChip label="Género" field="genre" />
    <MultiChip label="Formato" field="formats" options={fmt} />
    <RangeInputs />
    <MultiChip label="Disponibilidad" field="availability" options={av} />
    <MultiChip label="Metadatos" field="metadata" options={md} />
    <MultiChip label="Letras" field="lyrics" options={ly} />
  </div>
}

/** Filtros activos como chips eliminables (modo compacto). */
function ActiveChips() {
  const policy = useMotionPolicy()
  const t = presence(policy, 'menu', 'scale')
  const f = useLibraryStore((s) => s.filters)
  const setFilter = useLibraryStore((s) => s.setFilter)
  const chips: { key: string; label: string; clear: () => void }[] = []
  for (const [k, l] of [['artist', 'Artista'], ['album', 'Álbum'], ['genre', 'Género']] as const) {
    const values = f[k]
    if (values.length) chips.push({
      key: k,
      label: values.length === 1 ? `${l}: ${values[0]}` : `${values.length} ${FIELD_LABEL[k]}`,
      clear: () => setFilter(k, []),
    })
  }
  for (const [k, l] of [['formats', 'Formato'], ['availability', 'Disponibilidad'], ['metadata', 'Metadatos'], ['lyrics', 'Letras']] as const) if (f[k].length) chips.push({ key: k, label: `${l} (${f[k].length})`, clear: () => setFilter(k, []) })
  if (f.modifiedFrom || f.modifiedTo || f.durationMin || f.durationMax) chips.push({ key: 'range', label: 'Fecha y duración', clear: () => { setFilter('modifiedFrom', ''); setFilter('modifiedTo', ''); setFilter('durationMin', ''); setFilter('durationMax', '') } })
  if (!chips.length) return null
  // Grupo pequeño y acotado (≤ 8 chips): entrada/salida y recolocación con layout.
  return <div className="flex w-full gap-2 overflow-x-auto pb-1 [scrollbar-width:none]" aria-label="Filtros activos">
    <AnimatePresence initial={false} mode="popLayout">
      {chips.map((c) => <motion.button layout={!policy.lite} key={c.key} {...t} className={cn(chip, chipOn, 'max-w-60')} onClick={c.clear} aria-label={`Quitar ${c.label}`}><span className="truncate">{c.label}</span><X size={12} className="shrink-0" /></motion.button>)}
    </AnimatePresence>
  </div>
}

export function FilterBar({ compact = false }: { compact?: boolean }) {
  const filters = useLibraryStore((s) => s.filters)
  const clear = useLibraryStore((s) => s.clearFilters)
  const [drawer, setDrawer] = useState(false)
  const active = activeFilterCount(filters)
  const n = active + (filters.q ? 1 : 0)
  if (compact) {
    return <div className="flex w-full min-w-0 flex-col gap-2" role="toolbar" aria-label="Filtros">
      <div className="flex min-w-0 items-center gap-2">
        <TableFilterInput grow />
        <button className={cn(chip, active ? chipOn : chipIdle)} onClick={() => setDrawer(true)} aria-haspopup="dialog">
          <SlidersHorizontal size={13} /> Filtros{active > 0 && <span className="rounded-full bg-accent px-1.5 text-[10px] font-semibold text-accent-fg">{active}</span>}
        </button>
      </div>
      <ActiveChips />
      <Drawer open={drawer} onOpenChange={setDrawer} title="Filtros">
        <FilterChips stacked />
        <div className="mt-4 flex gap-2">
          <button className="nz-btn-ghost flex-1" onClick={clear} disabled={n === 0}>Limpiar filtros</button>
          <button className="nz-btn-primary flex-1" onClick={() => setDrawer(false)}>Ver canciones</button>
        </div>
      </Drawer>
    </div>
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" role="toolbar" aria-label="Filtros">
      <TableFilterInput />
      <FilterChips />
      {n > 0 && (
        <button className="flex h-8 items-center gap-1 rounded-full px-3 text-[12px] text-muted hover:bg-hover hover:text-fg" onClick={clear}>
          <X size={13} /> Limpiar filtros
        </button>
      )}
    </div>
  )
}

/** Búsqueda que reduce la lista visible y se combina con los demás filtros.
 *  Ctrl+K conserva el modo «Localizar canción» y también ofrece «Filtrar la lista». */
function TableFilterInput({ grow }: { grow?: boolean }) {
  const q = useLibraryStore((s) => s.filters.q)
  const setFilter = useLibraryStore((s) => s.setFilter)
  return (
    <label className={cn(
      'group relative flex h-9 shrink-0 cursor-text items-center gap-2 rounded-full border bg-chip pl-3 pr-1.5 transition-[border-color,box-shadow,background-color] duration-[var(--motion-feedback)]',
      'hover:border-line-strong focus-within:border-accent focus-within:bg-content focus-within:shadow-[0_0_0_4px_var(--accent-soft)]',
      grow ? 'min-w-0 flex-1' : 'w-60',
      q ? 'border-accent/60 bg-accent-soft' : 'border-line',
    )}>
      <ListFilter size={14} className={cn('shrink-0 transition-colors', q ? 'text-accent' : 'text-faint group-focus-within:text-accent')} aria-hidden />
      <input
        type="search"
        value={q}
        onChange={(e) => setFilter('q', e.target.value)}
        placeholder="Buscar dentro de esta lista…"
        aria-label="Filtrar la tabla por texto"
        className="nz-field-input min-w-0 flex-1 bg-transparent text-[12.5px] text-fg outline-none placeholder:text-faint [&::-webkit-search-cancel-button]:hidden"
      />
      {q && (
        <button type="button" className="grid size-6 place-items-center rounded-full bg-chip text-muted transition-colors hover:bg-chip-strong hover:text-fg" onClick={() => setFilter('q', '')} aria-label="Quitar filtro de texto">
          <X size={12} />
        </button>
      )}
    </label>
  )
}
