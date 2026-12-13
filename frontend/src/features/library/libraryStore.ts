import type { ColumnOrderState, ColumnSizingState, SortingState, VisibilityState } from '@tanstack/react-table'
import { create } from 'zustand'
import type { CoverRef } from '../../types/api'

/** Agrupación abierta (álbum, artista o género): filtra la vista de canciones por su
 *  identidad EXACTA. Es navegación, no una preferencia: no se guarda ni toca los filtros. */
export interface LibraryScope {
  kind: 'album' | 'artist' | 'genre'
  from: 'albums' | 'artists' | 'genres'
  title: string
  subtitle?: string
  covers: CoverRef[]
  album_key?: string
  album_artist_key?: string
  artist_key?: string
  genre_key?: string
}

export const scopeToQuery = (s: LibraryScope | null) =>
  s ? { album_key: s.album_key, album_artist_key: s.album_artist_key, artist_key: s.artist_key, genre_key: s.genre_key } : {}

export interface LibraryFilters {
  q: string
  artist: string[]
  album: string[]
  genre: string[]
  formats: string[]
  availability: string[]
  metadata: string[]
  /** enhanced | synced | plain | none */
  lyrics: string[]
  modifiedFrom: string // yyyy-mm-dd
  modifiedTo: string
  durationMin: string // minutos
  durationMax: string
}

export interface TablePrefs {
  sorting: SortingState
  columnVisibility: VisibilityState
  columnOrder: ColumnOrderState
  columnSizing: ColumnSizingState
}

export const DEFAULT_COLUMN_ORDER = [
  'select', 'artwork', 'title', 'artist', 'album', 'duration_ms', 'genre', 'year',
  'modified_utc', 'added_utc', 'extension', 'size_bytes', 'availability',
  'track_number', 'bitrate_kbps', 'sample_rate_hz',
]

export const DEFAULT_TABLE: TablePrefs = {
  sorting: [{ id: 'modified_utc', desc: true }],
  columnVisibility: { genre: false, year: false, added_utc: false, size_bytes: false, track_number: false, bitrate_kbps: false, sample_rate_hz: false },
  columnOrder: DEFAULT_COLUMN_ORDER,
  columnSizing: {},
}

export const EMPTY_FILTERS: LibraryFilters = {
  q: '', artist: [], album: [], genre: [], formats: [], availability: [], metadata: [], lyrics: [],
  modifiedFrom: '', modifiedTo: '', durationMin: '', durationMax: '',
}

interface LibraryState {
  filters: LibraryFilters
  table: TablePrefs
  hydrated: boolean
  focusedTrackId: string | null
  setFilter: <K extends keyof LibraryFilters>(key: K, value: LibraryFilters[K]) => void
  clearFilters: () => void
  setTable: (patch: Partial<TablePrefs>) => void
  resetTable: () => void
  hydrate: (table: Partial<TablePrefs> | null, filters: Partial<LibraryFilters> | null) => void
  focusTrack: (id: string | null) => void
  /** Petición de localizar una canción en la tabla (búsqueda global). */
  locate: { id: string; n: number } | null
  requestLocate: (id: string) => void
  clearLocate: () => void
  /** Revelado temporal: la tabla ignora los filtros para mostrar la canción localizada.
   *  No modifica los filtros guardados; cualquier cambio de filtro lo desactiva. */
  reveal: boolean
  setReveal: (v: boolean) => void
  scope: LibraryScope | null
  openScope: (scope: LibraryScope) => void
  clearScope: () => void
}

export const activeFilterCount = (f: LibraryFilters) =>
  (Object.keys(EMPTY_FILTERS) as (keyof LibraryFilters)[]).filter((k) => k !== 'q' && String(f[k]) !== String(EMPTY_FILTERS[k])).length

let locateSeq = 0

export const useLibraryStore = create<LibraryState>()((set) => ({
  filters: EMPTY_FILTERS,
  table: DEFAULT_TABLE,
  hydrated: false,
  focusedTrackId: null,
  setFilter: (key, value) => set((s) => ({ filters: { ...s.filters, [key]: value }, reveal: false })),
  clearFilters: () => set({ filters: EMPTY_FILTERS, reveal: false }),
  setTable: (patch) => set((s) => ({ table: { ...s.table, ...patch } })),
  resetTable: () => set({ table: DEFAULT_TABLE }),
  hydrate: (table, filters) =>
    set((s) => ({
      hydrated: true,
      table: table ? sanitizeTable({ ...DEFAULT_TABLE, ...table }) : s.table,
      filters: filters ? {
        ...EMPTY_FILTERS,
        ...filters,
        artist: selectedValues(filters.artist),
        album: selectedValues(filters.album),
        genre: selectedValues(filters.genre),
      } : s.filters,
    })),
  focusTrack: (id) => set({ focusedTrackId: id }),
  locate: null,
  requestLocate: (id) => set({ locate: { id, n: ++locateSeq } }),
  clearLocate: () => set({ locate: null }),
  reveal: false,
  setReveal: (reveal) => set({ reveal }),
  scope: null,
  openScope: (scope) => set({ scope, reveal: false }),
  clearScope: () => set({ scope: null }),
}))

/** Las preferencias guardadas antes de las selecciones múltiples contienen una cadena. */
function selectedValues(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string' && item.length > 0)
  return typeof value === 'string' && value ? [value] : []
}

/** Preferencias guardadas por versiones anteriores pueden carecer de columnas nuevas. */
function sanitizeTable(t: TablePrefs): TablePrefs {
  const known = new Set(DEFAULT_COLUMN_ORDER)
  const order = (t.columnOrder ?? []).filter((c) => known.has(c))
  for (const c of DEFAULT_COLUMN_ORDER) if (!order.includes(c)) order.push(c)
  const sorting = (t.sorting ?? []).filter((s) => known.has(s.id)).slice(0, 1)
  return { ...t, columnOrder: order, sorting: sorting.length ? sorting : DEFAULT_TABLE.sorting }
}
