export interface Health {
  status: string
  version: string
  database: string
  schema_revision: string | null
  tracks: number
  folders: number
  authenticated: boolean
  oauth_available: boolean
  sync_running: boolean
}

export type AccessMode = 'full' | 'picker'

export interface AuthProvider {
  profile: 'community' | 'developer'
  available: boolean
  reason: string | null
  access_mode: AccessMode | null
  client_type: 'web' | 'desktop' | null
  verified: boolean
  scope: string | null
  permission_summary: string | null
  permission_details: string | null
  privacy_url: string | null
}

export interface AuthProviders {
  providers: AuthProvider[]
  default_profile: string | null
  redirect_uri: string
}

export interface Account {
  id: string
  email: string | null
  display_name: string | null
  client_profile: 'community' | 'developer'
  access_mode: AccessMode
  connected: boolean
}

export interface AuthSession {
  authenticated: boolean
  account: Account | null
}

export type Availability = 'available' | 'unavailable' | 'missing' | 'trashed' | 'deleted'
export type MetadataState = 'pending' | 'enriched' | 'error' | 'needs_authorization' | 'provisional'
export type AudioFormat = 'mp3' | 'flac' | 'wav' | 'm4a' | 'aac' | 'ogg' | 'opus'

export interface Track {
  id: string
  folder_id: string
  source?: string
  external_id?: string
  title: string
  title_is_provisional: boolean
  filename: string
  extension: string
  artist: string | null
  album_artist: string | null
  album: string | null
  genre: string | null
  year: number | null
  duration_ms: number | null
  bitrate_kbps: number | null
  sample_rate_hz: number | null
  track_number?: number | null
  track_total?: number | null
  disc_number?: number | null
  disc_total?: number | null
  bits_per_sample?: number | null
  channels?: number | null
  codec?: string | null
  artwork_state: string
  artwork_hash?: string | null
  provisional_title?: string
  parent_external_id?: string | null
  size_bytes: number | null
  modified_utc: string | null
  added_utc: string | null
  enrichment_state: MetadataState
  availability: Availability
  sync_state: string
}

export interface TrackDetail extends Track {
  path: string
  source: string
  external_id: string
  mime_type: string | null
  md5_checksum: string | null
  sha256_checksum: string | null
  folder_name: string
  last_seen_utc: string | null
  missing_since_utc: string | null
  metadata_error: string | null
  enriched_utc?: string | null
  metadata_bytes_read?: number | null
}

export interface EnrichJob {
  id: string
  status: 'running' | 'completed' | 'cancelled' | 'failed'
  total: number
  done: number
  enriched: number
  skipped: number
  failed: number
  bytes_read: number
  current: string | null
  needs_authorization: { id: string; title: string; size_bytes: number; reason: string }[]
  errors: { id: string; title: string; error: string }[]
  updated_ids: string[]
  message: string | null
  allow_large: boolean
}

export type AutoState = 'idle' | 'running' | 'paused' | 'backoff' | 'disabled'

export interface AutoStatus {
  enabled: boolean
  background: boolean
  complete: boolean
  auto_full?: { enabled: boolean; max_mb: number; session_mb: number; used_bytes: number }
  available: boolean
  state: AutoState
  pause_reason: 'user' | 'budget' | 'auth' | null
  message: string | null
  backoff_seconds: number
  queued: { high: number; medium: number; low: number }
  active: string[]
  counts: { pending: number; enriched: number; error: number; needs_authorization: number }
  needs_authorization_bytes: number
  session: { enriched: number; failed: number; skipped: number; bytes: number; budget: number; budget_left: number }
  cursor: number
  updated_ids: string[]
  reset: boolean
}

export interface NeedsAuthList {
  items: { id: string; title: string; size_bytes: number; reason: string }[]
  total: number
  total_bytes: number
  max_full_download: number
}

export type EnrichRequest =
  | { track_ids: string[]; force?: boolean; allow_large?: boolean }
  | { album: { album: string; album_artist?: string | null }; force?: boolean; allow_large?: boolean }
  | { folder_parent_id: string; force?: boolean; allow_large?: boolean }

export interface TrackPage {
  items: Track[]
  total: number
  offset: number
  limit: number
}

export interface CountItem {
  value: string
  count: number
}

export interface LibraryStats {
  total: number
  visible: number
  total_size_bytes: number
  total_duration_ms: number
  by_availability: CountItem[]
  by_metadata: CountItem[]
  by_format: CountItem[]
  folders: number
  last_scan_utc: string | null
}

export interface FilterOptions {
  artists: CountItem[]
  albums: CountItem[]
  genres: CountItem[]
  formats: CountItem[]
  availability: CountItem[]
  metadata: CountItem[]
  lyrics?: CountItem[]
}

export interface DriveItem {
  id: string
  name: string
  is_folder: boolean
  mime_type: string
  size: number | null
  modified_utc: string | null
  is_audio: boolean
  registered: boolean
}

export interface DriveBrowse {
  folder_id: string
  items: DriveItem[]
  audio_count: number
}

export interface MusicFolder {
  id: string
  source: string
  kind: 'folder' | 'file'
  external_id: string
  name: string
  path: string
  enabled: boolean
  status: string
  status_checked_utc: string | null
  last_scan_utc: string | null
  last_scan_status: string | null
  created_utc: string | null
  track_count: number
  missing_count: number
}

export interface ScanJob {
  id: string
  mode: 'full' | 'incremental'
  status: 'running' | 'completed' | 'partial' | 'cancelled' | 'failed'
  phase: string
  folder_ids: string[]
  folders_done: number
  current_folder_id: string | null
  current_dir: string | null
  dirs_seen: number
  files_seen: number
  files_added: number
  files_updated: number
  files_unchanged: number
  files_missing: number
  api_calls: number
  errors_count: number
  errors: { path: string; error: string }[]
  started_utc: string
  finished_utc: string | null
  message: string | null
}

export interface Preference<T> {
  key: string
  value: T | null
  updated_utc: string | null
}

export interface LyricWord {
  start_ms: number
  end_ms: number
  text: string
}

export interface LyricLine {
  time_ms: number
  text: string
  /** Solo con LRC mejorado (marcas por palabra). */
  words?: LyricWord[]
}

export interface LyricsResponse {
  track_id: string
  status: 'not_loaded' | 'available' | 'none' | 'error'
  source: 'embedded' | 'lrc_file' | 'manual' | 'none' | null
  synced: boolean
  content: string | null
  lines: LyricLine[]
  offset_ms: number
  error: string | null
  updated_utc: string | null
}

export interface LyricsInput {
  content: string
  format?: 'auto' | 'text' | 'lrc'
}

// --- Agrupaciones de la biblioteca (E5) ---
export interface CoverRef { track_id: string; hash: string }
export interface AlbumGroup { album: string | null; artist: string | null; tracks: number; duration_ms: number; year: number | null; cover: CoverRef | null }
export interface ArtistGroup { artist: string | null; tracks: number; albums: number; covers: CoverRef[] }
export interface GenreGroup { genre: string | null; tracks: number; artists: number; cover: CoverRef | null }
export interface GroupPage<T> { items: T[]; total: number; offset: number; limit: number }

/** Posibles duplicados (solo lectura): mismo MD5 o mismo título/artista y duración. */
export type DuplicateKind = 'exact' | 'probable'
export interface DuplicateTrack extends Track { path: string; folder_name: string }
export interface DuplicateGroup { id: string; kind: DuplicateKind; reason: string; tracks: DuplicateTrack[] }
export interface DuplicatePage { items: DuplicateGroup[]; total: number; offset: number; limit: number; counts: { dismissed?: number; exact: number; probable: number; exact_tracks: number; probable_tracks: number } }
