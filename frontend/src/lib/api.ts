import type { AutoStatus, NeedsAuthList, EnrichJob, EnrichRequest, Track, AuthProviders, AuthSession, DriveBrowse, FilterOptions, Health, LibraryStats, MusicFolder, Preference, ScanJob, TrackDetail, TrackPage, LyricsResponse, LyricsInput, AlbumGroup, ArtistGroup, GenreGroup, GroupPage, CoverRef, CountItem, DuplicateKind, DuplicatePage } from '../types/api'

export class ApiError extends Error {
  status: number
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/** Evento global: la sesión ya no es válida (cookie caducada, cuenta desconectada). */
export const UNAUTHORIZED_EVENT = 'nezzen:unauthorized'

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) }
  if (init?.body) headers['Content-Type'] = 'application/json'
  // Cabecera anti-CSRF exigida por el backend en toda petición que modifica estado.
  if (method !== 'GET' && method !== 'HEAD') headers['X-Nezzen-CSRF'] = '1'
  const res = await fetch(path, { ...init, headers, credentials: 'same-origin' })
  if (!res.ok) {
    let message = `El backend respondió ${res.status}`
    let code: string | undefined
    try {
      const body = await res.json()
      const d = body?.detail
      if (typeof d === 'string') message = d
      else if (d?.message) {
        message = d.message
        code = d.code
      } else if (Array.isArray(d)) message = 'Parámetros no válidos'
    } catch {
      /* cuerpo vacío */
    }
    if (res.status === 401 && code === 'auth_required') window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
    throw new ApiError(res.status, message, code)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export const fetchHealth = (signal?: AbortSignal) => api<Health>('/api/health', { signal })

export interface TrackQuery {
  offset: number
  limit: number
  sort: string
  order: 'asc' | 'desc'
  q?: string
  artist?: string | string[]
  album?: string | string[]
  genre?: string | string[]
  format?: string[]
  availability?: string[]
  metadata?: string[]
  lyrics?: string[]
  modified_from?: string
  modified_to?: string
  duration_min?: number
  duration_max?: number
  /** Identidad exacta de una agrupación (E5). '' significa «sin valor» y SÍ se envía. */
  album_key?: string
  album_artist_key?: string
  artist_key?: string
  genre_key?: string
}

const EXACT_KEYS = new Set(['album_key', 'album_artist_key', 'artist_key', 'genre_key'])

export function trackSearchParams(q: TrackQuery): URLSearchParams {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || (v === '' && !EXACT_KEYS.has(k))) continue
    if (Array.isArray(v)) v.forEach((x) => p.append(k, String(x)))
    else p.set(k, String(v))
  }
  return p
}

export const fetchTracks = (q: TrackQuery, signal?: AbortSignal) =>
  api<TrackPage>(`/api/tracks?${trackSearchParams(q)}`, { signal })
export const fetchTrack = (id: string, signal?: AbortSignal) => api<TrackDetail>(`/api/tracks/${encodeURIComponent(id)}`, { signal })
export const fetchStats = (signal?: AbortSignal) => api<LibraryStats>('/api/library/stats', { signal })
export const fetchFilterOptions = (signal?: AbortSignal) => api<FilterOptions>('/api/library/filter-options', { signal })

// --- Agrupaciones (E5): paginadas en el servidor; el frontend nunca agrupa la biblioteca ---
export type GroupKind = 'albums' | 'artists' | 'genres'
export interface GroupQuery { q?: string; sort: string; order: 'asc' | 'desc'; offset: number; limit: number }
const groupParams = (g: GroupQuery) => trackSearchParams(g as unknown as TrackQuery)
export const fetchAlbums = (g: GroupQuery, signal?: AbortSignal) => api<GroupPage<AlbumGroup>>(`/api/library/albums?${groupParams(g)}`, { signal })
export const fetchArtists = (g: GroupQuery, signal?: AbortSignal) => api<GroupPage<ArtistGroup>>(`/api/library/artists?${groupParams(g)}`, { signal })
export const fetchGenres = (g: GroupQuery, signal?: AbortSignal) => api<GroupPage<GenreGroup>>(`/api/library/genres?${groupParams(g)}`, { signal })
/** Posibles duplicados por grupos (solo lectura; nunca borra ni fusiona). */
export const fetchDuplicates = (kind: DuplicateKind, offset: number, limit: number, signal?: AbortSignal) =>
  api<DuplicatePage>(`/api/library/duplicates?${new URLSearchParams({ kind, offset: String(offset), limit: String(limit) })}`, { signal })
/** «No es duplicado»: oculta ese grupo (solo esta vista). */
export const dismissDuplicate = (trackIds: string[]) => api<void>('/api/library/duplicates/dismiss', { method: 'POST', body: JSON.stringify({ track_ids: trackIds }) })
export const restoreDuplicates = () => api<void>('/api/library/duplicates/dismissed', { method: 'DELETE' })
/** Valores de un filtro con búsqueda y paginación (sin el tope de 500). */
export const fetchFilterValues = (field: 'artist' | 'album' | 'genre', q: string, offset: number, limit: number, signal?: AbortSignal) =>
  api<GroupPage<CountItem>>(`/api/library/values?${new URLSearchParams({ field, q, offset: String(offset), limit: String(limit) })}`, { signal })
/** Portada de un grupo: la de una pista real que la tiene. */
export const coverUrl = (c: CoverRef | null | undefined, size: 'thumb' | 'large' = 'thumb') =>
  c ? artworkUrl({ id: c.track_id, artwork_hash: c.hash }, size) : null

// --- autenticación (la sesión es una cookie HttpOnly; JS nunca ve tokens) ---
export const fetchSession = (signal?: AbortSignal) => api<AuthSession>('/api/auth/session', { signal })
export const fetchProviders = (signal?: AbortSignal) => api<AuthProviders>('/api/auth/providers', { signal })
export function authStartUrl(opts: { profile?: string; mode?: 'login' | 'switch' | 'pick' } = {}): string {
  const p = new URLSearchParams()
  if (opts.profile) p.set('profile', opts.profile)
  if (opts.mode && opts.mode !== 'login') p.set('mode', opts.mode)
  const q = p.toString()
  return `/api/auth/google/start${q ? `?${q}` : ''}`
}
export const completeAuth = (body: { code?: string; state?: string; error?: string; picked_file_ids?: string }) =>
  api<AuthSession>('/api/auth/google/complete', { method: 'POST', body: JSON.stringify(body) })
/** Precarga el inicio de una canción en el backend (siguiente de la cola). */
export const prefetchTrack = (id: string) => api<void>(`/api/tracks/${id}/prefetch`, { method: 'POST' }).catch(() => {})
export const logout = () => api<{ logged_out: boolean }>('/api/auth/logout', { method: 'POST' })
export const disconnectAccount = () => api<{ disconnected: boolean; revoked_remotely: boolean }>('/api/auth/disconnect', { method: 'POST' })
export const deleteAccountData = () =>
  api<{ deleted: boolean; revoked_remotely: boolean; tracks: number; folders: number }>('/api/auth/account?confirm=true', { method: 'DELETE' })

export const browseDrive = (parent: string, signal?: AbortSignal) =>
  api<DriveBrowse>(`/api/drive/folders?parent=${encodeURIComponent(parent)}`, { signal })

export const fetchFolders = (signal?: AbortSignal) => api<MusicFolder[]>('/api/folders', { signal })
export const addFolder = (external_id: string) => api<MusicFolder>('/api/folders', { method: 'POST', body: JSON.stringify({ external_id }) })
export const updateFolder = (id: string, patch: { name?: string; enabled?: boolean }) =>
  api<MusicFolder>(`/api/folders/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
export const removeFolder = (id: string) => api<{ removed: boolean; tracks_removed: number }>(`/api/folders/${id}?confirm=true`, { method: 'DELETE' })

export const fetchCurrentScan = (signal?: AbortSignal) => api<ScanJob | null>('/api/scans/current', { signal })
export const startScan = (body: { mode?: 'incremental' | 'full'; folder_id?: string }) =>
  api<ScanJob>('/api/scans', { method: 'POST', body: JSON.stringify(body) })
export const cancelScan = () => api<ScanJob>('/api/scans/current/cancel', { method: 'POST' })

// --- enriquecimiento (Entrega C) ---
export const startEnrichment = (body: EnrichRequest) => api<EnrichJob>('/api/enrichment', { method: 'POST', body: JSON.stringify(body) })
export const fetchEnrichment = (signal?: AbortSignal) => api<EnrichJob | null>('/api/enrichment/current', { signal })
export const cancelEnrichment = () => api<EnrichJob>('/api/enrichment/current/cancel', { method: 'POST' })
/** URL inmutable de la portada (el hash invalida la caché del navegador al cambiar). */
export const artworkUrl = (t: Pick<Track, 'id' | 'artwork_hash'>, size: 'thumb' | 'large' | 'xl' = 'thumb') =>
  t.artwork_hash ? `/api/tracks/${encodeURIComponent(t.id)}/artwork?size=${size}&v=${t.artwork_hash.slice(0, 16)}` : null

export const fetchPreference = <T,>(key: string, signal?: AbortSignal) => api<Preference<T>>(`/api/preferences/${key}`, { signal })
export const savePreference = <T,>(key: string, value: T) =>
  api<Preference<T>>(`/api/preferences/${key}`, { method: 'PUT', body: JSON.stringify({ value }) })

// --- cola automática de enriquecimiento ---
export const fetchAutoStatus = (since: number, signal?: AbortSignal) => api<AutoStatus>(`/api/enrichment/auto?since=${since}`, { signal })
export const prioritizeTracks = (body: { track_ids: string[]; level?: 'high' | 'medium'; visible?: boolean }) =>
  api<{ queued: number }>('/api/enrichment/auto/prioritize', { method: 'POST', body: JSON.stringify(body) })
export const autoAction = (action: 'pause' | 'resume' | 'cancel') => api<AutoStatus>(`/api/enrichment/auto/${action}`, { method: 'POST' })
export const saveAutoSettings = (body: { enabled?: boolean; background?: boolean; auto_full?: boolean }) =>
  api<AutoStatus>('/api/enrichment/auto/settings', { method: 'PUT', body: JSON.stringify(body) })
export const fetchNeedsAuthorization = (signal?: AbortSignal) => api<NeedsAuthList>('/api/enrichment/needs-authorization', { signal })

export interface CollectionTrack extends Track {}
export interface CollectionImportTrack { title: string; artist: string; album: string; position?: number; play_count?: number; last_played_utc?: string | null }
export interface CollectionImportPayload { playlists: { name: string; tracks: CollectionImportTrack[] }[]; favorites: CollectionImportTrack[]; stats: CollectionImportTrack[] }
export interface CollectionImportPreview { matched: number; ambiguous: number; not_found: number; items: { kind: string; playlist?: string; title: string; artist: string; album: string; status: 'matched' | 'ambiguous' | 'not_found'; track_id: string | null; candidates: { id: string; title: string; artist: string | null; album: string | null }[] }[] }
export const fetchFavorites = (signal?: AbortSignal) => api<{ items: CollectionTrack[]; total: number }>('/api/collections/favorites', { signal })
export const fetchPlaylists = (signal?: AbortSignal) => api<{ id: string; name: string; track_count: number }[]>('/api/collections', { signal })
export const fetchPlaylist = (id: string, signal?: AbortSignal) => api<{ id: string; name: string; items: CollectionTrack[]; total: number }>(`/api/collections/${encodeURIComponent(id)}`, { signal })
export const fetchMostPlayed = (signal?: AbortSignal) => api<{ items: { track: CollectionTrack; play_count: number; last_played_utc: string | null }[]; total: number }>('/api/collections/most-played', { signal })
export const setTrackFavorite = (id: string, favorite: boolean) => api<{ track_id: string; favorite: boolean }>(`/api/collections/tracks/${encodeURIComponent(id)}/favorite`, { method: 'PUT', body: JSON.stringify({ favorite }) })
export const deletePlaylist = (id: string) => api<{ deleted: boolean }>(`/api/collections/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const previewCollectionImport = (body: CollectionImportPayload) => api<CollectionImportPreview>('/api/collections/import/preview', { method: 'POST', body: JSON.stringify(body) })
export const applyCollectionImport = (body: CollectionImportPayload) => api<{ favorites_added: number; tracks_updated: number; playlists_added: number; unmatched: number }>('/api/collections/import/apply', { method: 'POST', body: JSON.stringify({ ...body, confirmed: true }) })
export const fetchTracksByIds = (ids: string[], signal?: AbortSignal) =>
  api<Track[]>(`/api/tracks/by-ids?${ids.map((id) => `ids=${encodeURIComponent(id)}`).join('&')}`, { signal })
export const fetchAutoEstimate = (signal?: AbortSignal) =>
  api<{ pending: number; sample: number; avg_bytes_per_track: number | null; estimated_bytes: number | null }>('/api/enrichment/auto/estimate', { signal })
export const startCompleteLibrary = () => api<AutoStatus>('/api/enrichment/auto/complete', { method: 'POST', body: JSON.stringify({ confirm: true }) })
export const searchTracks = (q: string, offset: number, limit = 30, signal?: AbortSignal) =>
  api<TrackPage>(`/api/tracks/search?${new URLSearchParams({ q, offset: String(offset), limit: String(limit) })}`, { signal })
export const fetchTrackIds = (query: Omit<TrackQuery, 'offset' | 'limit'>, signal?: AbortSignal) =>
  api<{ ids: string[]; total: number; truncated: boolean }>(`/api/tracks/ids?${trackSearchParams(query as TrackQuery)}`, { signal })
export const fetchTrackPosition = (id: string, query: Omit<TrackQuery, 'offset' | 'limit'>, signal?: AbortSignal) =>
  api<{ index: number | null; total: number; visible_without_filters: number | null }>(`/api/tracks/${encodeURIComponent(id)}/position?${trackSearchParams(query as TrackQuery)}`, { signal })

const lyricsPath = (id: string) => `/api/tracks/${encodeURIComponent(id)}/lyrics`
export const fetchLyrics = (id: string, signal?: AbortSignal) => api<LyricsResponse>(lyricsPath(id), { signal })
export const refreshLyrics = (id: string, signal?: AbortSignal) => api<LyricsResponse>(`${lyricsPath(id)}/refresh`, { method: 'POST', signal })
export const saveLyrics = (id: string, body: LyricsInput) => api<LyricsResponse>(lyricsPath(id), { method: 'PUT', body: JSON.stringify(body) })
export const saveLyricsOffset = (id: string, offset_ms: number) => api<LyricsResponse>(lyricsPath(id), { method: 'PATCH', body: JSON.stringify({ offset_ms }) })
export const resetLyrics = (id: string) => api<LyricsResponse>(lyricsPath(id), { method: 'DELETE' })
