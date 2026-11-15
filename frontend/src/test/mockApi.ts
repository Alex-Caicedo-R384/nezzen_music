import { vi } from 'vitest'
import type { LyricsResponse, Track } from '../types/api'

export const makeLyrics = (track_id: string, patch: Partial<LyricsResponse> = {}): LyricsResponse => ({
  track_id, status: 'available', source: 'embedded', synced: false, content: 'Letra de prueba',
  lines: [], offset_ms: 0, error: null, updated_utc: '2026-10-16T12:00:00Z', ...patch,
})

export function makeTrack(i: number, over: Partial<Track> = {}): Track {
  return {
    id: `t${i}`, folder_id: 'f1', title: `Canción ${i}`, title_is_provisional: true, filename: `Canción ${i}.mp3`, extension: 'mp3',
    artist: null, album_artist: null, album: null, genre: null, year: null, duration_ms: null, bitrate_kbps: null, sample_rate_hz: null,
    artwork_state: 'pending', size_bytes: 1000 + i, modified_utc: new Date(Date.UTC(2026, 0, 1 + (i % 28))).toISOString(),
    added_utc: '2026-02-01T00:00:00Z', enrichment_state: 'pending', availability: 'available', sync_state: 'synced', ...over,
  }
}

export interface MockAccount {
  id: string
  email: string | null
  display_name: string | null
  client_profile: 'community' | 'developer'
  access_mode: 'full' | 'picker'
  connected: boolean
}

export const ALICE: MockAccount = { id: '11111111-1111-1111-1111-111111111111', email: 'alice@example.com', display_name: 'Alice', client_profile: 'developer', access_mode: 'full', connected: true }

export interface MockState {
  session: MockAccount | null
  providers: { profile: string; available: boolean; reason: string | null; access_mode: string | null; verified?: boolean }[]
  tracks: Track[]
  prefs: Record<string, unknown>
  folders: unknown[]
  job: unknown
  enrich: Record<string, unknown> | null
  auto: Record<string, unknown>
  needsAuth: { id: string; title: string; size_bytes: number; reason: string }[]
  streamStatus?: number
  calls: { method: string; url: URL; body?: unknown }[]
  failTracks?: boolean
  lyrics: Record<string, LyricsResponse>
  lyricsRefresh: Record<string, LyricsResponse>
  lyricsSaved: Record<string, LyricsResponse>
  lyricsSaveError?: string
}

export function mockApi(partial: Partial<MockState> = {}): MockState {
  const dismissedDup = new Set<string>()
  const state: MockState = {
    session: ALICE,
    providers: [
      { profile: 'community', available: false, reason: 'El cliente OAuth comunitario aún no está registrado ni distribuido.', access_mode: null },
      { profile: 'developer', available: true, reason: null, access_mode: 'full' },
    ],
    tracks: [],
    prefs: {},
    folders: [],
    job: null,
    enrich: null,
    auto: {},
    needsAuth: [],
    calls: [],
    lyrics: {},
    lyricsRefresh: {},
    lyricsSaved: {},
    ...partial,
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://127.0.0.1:5173')
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      state.calls.push({ method, url, body })
      const p = url.pathname
      const headers = new Headers(init?.headers)
      if (method !== 'GET' && headers.get('X-Nezzen-CSRF') !== '1') return json({ detail: { code: 'csrf', message: 'Falta la cabecera anti-CSRF.' } }, 403)
      if (p === '/api/health')
        return json({ status: 'ok', version: '0.3.0', database: 'ok', schema_revision: '0003', tracks: state.tracks.length, folders: state.folders.length, authenticated: !!state.session, oauth_available: true, sync_running: false })
      if (p === '/api/auth/session') return json({ authenticated: !!state.session, account: state.session })
      if (p === '/api/auth/providers') {
        const providers = state.providers.map((x) => ({ client_type: x.profile === 'community' ? 'desktop' : 'web', verified: false, privacy_url: null, ...x,
          scope: x.access_mode === 'picker' ? 'drive.file' : x.access_mode ? 'drive.readonly' : null,
          permission_summary: x.access_mode === 'picker' ? 'Acceder solo a los archivos y carpetas que elijas en Google Drive.' : x.access_mode ? 'Ver y descargar tus archivos de Google Drive (solo lectura).' : null,
          permission_details: x.access_mode ? 'Detalles del permiso.' : null }))
        return json({ providers, default_profile: providers.find((x) => x.available)?.profile ?? null, redirect_uri: 'x' })
      }
      if (p === '/api/auth/google/complete') {
        if (body.error) return json({ detail: { code: 'oauth_cancelled', message: body.error } }, 400)
        state.session = ALICE
        return json({ authenticated: true, account: ALICE })
      }
      if (p === '/api/auth/logout' || p === '/api/auth/disconnect') {
        state.session = null
        return json({ logged_out: true, disconnected: true, revoked_remotely: true })
      }
      if (p === '/api/auth/account') {
        state.session = null
        return json({ deleted: true, revoked_remotely: true, tracks: state.tracks.length, folders: state.folders.length })
      }
      if (!state.session) return json({ detail: { code: 'auth_required', message: 'Inicia sesión con Google.' } }, 401)
      if (p.endsWith('/edit/preview')) {
        if (state.lyricsSaveError) return json({ detail: state.lyricsSaveError }, 422)
        return json({ token: JSON.stringify({ id: p.split('/')[3], content: body.changes.lyrics }), changes: { lyrics: { before: null, after: body.changes.lyrics } }, cover: false, lines: [], target: 'drive' })
      }
      if (p.endsWith('/edit/confirm')) {
        const { id, content } = JSON.parse(body.token)
        state.lyrics[id] = makeLyrics(id, { source: 'embedded', content })
        state.lyricsRefresh[id] = state.lyrics[id]
        return json({ saved: true })
      }
      if (p.startsWith('/api/editor/preview/') && method === 'DELETE') return new Response(null, { status: 204 })
      if (/^\/api\/tracks\/[^/]+\/lyrics(?:\/refresh)?$/.test(p)) {
        const id = p.split('/')[3]
        const empty = makeLyrics(id, { status: 'not_loaded', source: null, content: null })
        if (method === 'POST') state.lyrics[id] = state.lyricsRefresh[id] ?? makeLyrics(id, { status: 'none', source: 'none', content: null })
        if (method === 'PUT') {
          if (state.lyricsSaveError) return json({ detail: state.lyricsSaveError }, 422)
          state.lyrics[id] = state.lyricsSaved[id] ?? makeLyrics(id, { source: 'manual', content: body.content })
        }
        if (method === 'PATCH') state.lyrics[id] = { ...(state.lyrics[id] ?? empty), offset_ms: body.offset_ms }
        if (method === 'DELETE') state.lyrics[id] = empty
        return json(state.lyrics[id] ?? empty)
      }
      const listFor = (sp: URLSearchParams) => {
        const q = (sp.get('q') ?? '').toLowerCase()
        const formats = sp.getAll('format')
        const album = sp.get('album')
        let items = state.tracks.filter((t) => (!q || t.title.toLowerCase().includes(q)) && (!formats.length || formats.includes(t.extension)) && (!album || t.album === album))
        const exact = (k: string, get: (t: Track) => string | null | undefined) => { const v = sp.get(k); if (v !== null) items = items.filter((t) => (get(t) ?? '') === v) }
        exact('album_key', (t) => t.album)
        if (sp.get('album_key')) exact('album_artist_key', (t) => t.album_artist || t.artist)
        exact('artist_key', (t) => t.artist)
        exact('genre_key', (t) => t.genre)
        const sort = (sp.get('sort') ?? 'modified_utc') as keyof Track
        const dir = sp.get('order') === 'asc' ? 1 : -1
        items = [...items].sort((a, b) => (String(a[sort] ?? '') < String(b[sort] ?? '') ? -dir : String(a[sort] ?? '') > String(b[sort] ?? '') ? dir : a.id < b.id ? -dir : dir))
        return items
      }
      if (p === '/api/tracks/search') {
        const q = (url.searchParams.get('q') ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
        const offset = Number(url.searchParams.get('offset') ?? 0)
        const limit = Number(url.searchParams.get('limit') ?? 30)
        const norm = (x: string | null | undefined) => (x ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
        const hits = state.tracks.filter((t) => q.split(/\s+/).every((w) => `${norm(t.title)} ${norm(t.artist)} ${norm(t.album)} ${norm(t.genre)} ${norm(t.filename)}`.includes(w)))
        return json({ items: hits.slice(offset, offset + limit), total: hits.length, offset, limit })
      }
      if (p === '/api/tracks/ids') {
        const ids = listFor(url.searchParams).map((t) => t.id)
        return json({ ids, total: ids.length, truncated: false })
      }
      if (/^\/api\/tracks\/[^/]+\/position$/.test(p)) {
        const id = p.split('/')[3]
        const ids = listFor(url.searchParams).map((t) => t.id)
        const i = ids.indexOf(id)
        const all = listFor(new URLSearchParams({ sort: url.searchParams.get('sort') ?? 'modified_utc', order: url.searchParams.get('order') ?? 'desc' })).map((t) => t.id)
        return json({ index: i >= 0 ? i : null, total: ids.length, visible_without_filters: i >= 0 ? null : all.indexOf(id) })
      }
      if (p === '/api/tracks') {
        if (state.failTracks) return json({ detail: 'fallo' }, 500)
        const offset = Number(url.searchParams.get('offset') ?? 0)
        const limit = Number(url.searchParams.get('limit') ?? 200)
        const items = listFor(url.searchParams)
        return json({ items: items.slice(offset, offset + limit), total: items.length, offset, limit })
      }
      if (p.endsWith('/stream')) {
        const st = state.streamStatus ?? 206
        if (st === 401) return json({ detail: { code: 'drive_auth_required', message: 'Autorización caducada' } }, 401)
        if (st >= 400) return json({ detail: { code: 'drive_error', message: 'Fallo de Drive' } }, st)
        return new Response(new Uint8Array([0xff]), { status: 206, headers: { 'Content-Range': 'bytes 0-0/1000' } })
      }
      if (p === '/api/tracks/by-ids') {
        const ids = url.searchParams.getAll('ids')
        return json(state.tracks.filter((t) => ids.includes(t.id)))
      }
      if (p === '/api/enrichment/auto/estimate')
        return json({ pending: state.tracks.filter((t) => t.enrichment_state === 'pending').length, sample: 10, avg_bytes_per_track: 350000, estimated_bytes: state.tracks.filter((t) => t.enrichment_state === 'pending').length * 350000 })
      if (p === '/api/enrichment/auto/complete') state.auto = { ...state.auto, complete: !!body?.confirm, state: 'running' }
      if (p === '/api/enrichment/auto' || p.startsWith('/api/enrichment/auto/')) {
        if (p.endsWith('/settings')) state.auto = { ...state.auto, ...body }
        if (p.endsWith('/pause')) state.auto = { ...state.auto, state: 'paused', pause_reason: 'user' }
        if (p.endsWith('/resume')) state.auto = { ...state.auto, state: 'running', pause_reason: null }
        if (p.endsWith('/prioritize')) return json({ queued: body.track_ids.length })
        const pending = state.tracks.filter((t) => t.enrichment_state === 'pending').length
        return json({
          enabled: true, background: true, complete: false, auto_full: { enabled: false, max_mb: 50, session_mb: 300, used_bytes: 0 }, available: true, state: 'idle', pause_reason: null, message: null, backoff_seconds: 0,
          queued: { high: 0, medium: 0, low: 0 }, active: [],
          counts: { pending, enriched: state.tracks.length - pending, error: 0, needs_authorization: state.needsAuth.length },
          needs_authorization_bytes: state.needsAuth.reduce((a, x) => a + x.size_bytes, 0),
          session: { enriched: 0, failed: 0, skipped: 0, bytes: 0, budget: 268435456, budget_left: 268435456 },
          cursor: 0, updated_ids: [], reset: false, ...state.auto,
        })
      }
      if (p === '/api/enrichment/needs-authorization')
        return json({ items: state.needsAuth, total: state.needsAuth.length, total_bytes: state.needsAuth.reduce((a, x) => a + x.size_bytes, 0), max_full_download: 314572800 })
      if (p.startsWith('/api/tracks/')) {
        const t = state.tracks.find((x) => x.id === p.split('/')[3])
        return t ? json({ ...t, path: `Música/${t.filename}`, source: 'google_drive', external_id: 'x', mime_type: 'audio/mpeg', md5_checksum: null, sha256_checksum: null, folder_name: 'Música', last_seen_utc: null, missing_since_utc: null, metadata_error: null }) : json({ detail: 'no' }, 404)
      }
      if (p === '/api/library/stats')
        return json({ total: state.tracks.length, visible: state.tracks.length, total_size_bytes: 0, total_duration_ms: 0, by_availability: [], by_metadata: [], by_format: [], folders: state.folders.length, last_scan_utc: null })
      // E5: agrupaciones y valores de filtro, calculados en el «servidor» simulado.
      if (p === '/api/library/albums' || p === '/api/library/artists' || p === '/api/library/genres' || p === '/api/library/values') {
        const visible = state.tracks.filter((t) => t.availability !== 'trashed' && t.availability !== 'deleted')
        const offset = Number(url.searchParams.get('offset') ?? 0)
        const limit = Number(url.searchParams.get('limit') ?? 60)
        const q = (url.searchParams.get('q') ?? '').toLowerCase()
        const page = <T,>(all: T[]) => json({ items: all.slice(offset, offset + limit), total: all.length, offset, limit })
        if (p === '/api/library/values') {
          const field = url.searchParams.get('field') as 'artist' | 'album' | 'genre'
          const m = new Map<string, number>()
          for (const t of visible) { const v = t[field]; if (v && (!q || v.toLowerCase().includes(q))) m.set(v, (m.get(v) ?? 0) + 1) }
          return page([...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value, count]) => ({ value, count })))
        }
        const key = (t: Track) => (p.endsWith('albums') ? `${t.album ?? ''}\u0000${t.album ? (t.album_artist || t.artist || '') : ''}` : p.endsWith('artists') ? t.artist ?? '' : t.genre ?? '')
        const groups = new Map<string, Track[]>()
        for (const t of visible) groups.set(key(t), [...(groups.get(key(t)) ?? []), t])
        const cover = (ts: Track[]) => { const t = ts.find((x) => x.artwork_hash); return t ? { track_id: t.id, hash: t.artwork_hash! } : null }
        const items = [...groups].filter(([k]) => !q || k.toLowerCase().includes(q)).sort((a, b) => Number(a[0] === '' || a[0].startsWith('\u0000')) - Number(b[0] === '' || b[0].startsWith('\u0000')) || a[0].localeCompare(b[0])).map(([k, ts]) => {
          const [album, artist] = k.split('\u0000')
          if (p.endsWith('albums')) return { album: album || null, artist: artist || null, tracks: ts.length, duration_ms: 0, year: null, cover: cover(ts) }
          if (p.endsWith('artists')) return { artist: k || null, tracks: ts.length, albums: new Set(ts.map((t) => t.album).filter(Boolean)).size, covers: cover(ts) ? [cover(ts)] : [] }
          return { genre: k || null, tracks: ts.length, artists: new Set(ts.map((t) => t.artist).filter(Boolean)).size, cover: cover(ts) }
        })
        return page(items)
      }
      if (p === '/api/library/duplicates/dismiss' && method === 'POST') { dismissedDup.add([...body.track_ids].sort().join()); return new Response(null, { status: 204 }) }
      if (p === '/api/library/duplicates/dismissed' && method === 'DELETE') { dismissedDup.clear(); return new Response(null, { status: 204 }) }
      if (p === '/api/library/duplicates') {
        // Idénticos: mismo md5_checksum (si los fixtures lo traen); probables: mismo título y artista.
        const kind = url.searchParams.get('kind') ?? 'exact'
        const vis = state.tracks.filter((t) => (t as { availability?: string }).availability !== 'trashed')
        const by = new Map<string, typeof vis>()
        for (const t of vis) {
          const k = kind === 'exact' ? (t as { md5_checksum?: string }).md5_checksum : t.artist ? `${t.title.toLowerCase()}|${t.artist.toLowerCase()}` : undefined
          if (k) by.set(k, [...(by.get(k) ?? []), t])
        }
        const groups = [...by.entries()].filter(([, ts]) => ts.length > 1 && !dismissedDup.has(ts.map((t) => t.id).sort().join())).map(([k, ts]) => ({ id: k, kind, reason: kind === 'exact' ? 'Mismo archivo (MD5 idéntico)' : 'Mismo título y artista · duración parecida', tracks: ts.map((t) => ({ ...t, path: `Música/${t.filename}`, folder_name: 'Música' })) }))
        const count = (k: string) => { const m = new Map<string, number>(); for (const t of vis) { const key = k === 'exact' ? (t as { md5_checksum?: string }).md5_checksum : t.artist ? `${t.title.toLowerCase()}|${t.artist.toLowerCase()}` : undefined; if (key) m.set(key, (m.get(key) ?? 0) + 1) } return [...m.values()].filter((n) => n > 1).length - (k === 'probable' ? dismissedDup.size : 0) }
        const o = Number(url.searchParams.get('offset') ?? 0), l = Number(url.searchParams.get('limit') ?? 30)
        return json({ items: groups.slice(o, o + l), total: groups.length, offset: o, limit: l, counts: { dismissed: dismissedDup.size, exact: count('exact'), probable: count('probable'), exact_tracks: 0, probable_tracks: 0 } })
      }
      if (p === '/api/library/filter-options')
        return json({ artists: [{ value: 'Bob', count: 2 }], albums: [], genres: [], formats: [{ value: 'mp3', count: 3 }, { value: 'flac', count: 1 }], availability: [{ value: 'available', count: 4 }], metadata: [{ value: 'pending', count: 4 }], lyrics: [{ value: 'enhanced', count: 1 }, { value: 'none', count: 3 }] })
      if (p.startsWith('/api/preferences/')) {
        const key = p.split('/')[3]
        if (method === 'PUT') state.prefs[key] = body.value
        return json({ key, value: state.prefs[key] ?? null, updated_utc: null })
      }
      if (p === '/api/enrichment' && method === 'POST') {
        state.enrich = { id: 'e1', status: 'completed', total: 1, done: 1, enriched: 1, skipped: 0, failed: 0, bytes_read: 0, current: null, needs_authorization: [], errors: [], updated_ids: [], message: null, allow_large: !!body.allow_large }
        return json(state.enrich, 202)
      }
      if (p === '/api/enrichment/current') return json(state.enrich)
      if (p === '/api/enrichment/current/cancel') {
        state.enrich = { ...(state.enrich ?? {}), status: 'cancelled' }
        return json(state.enrich)
      }
      if (p === '/api/scans/current') return json(state.job)
      if (p === '/api/scans' && method === 'POST') return json({ ...(state.job as object), status: 'running' }, 202)
      if (p === '/api/folders') return json(state.folders)
      return json({ detail: 'no encontrado' }, 404)
    }),
  )
  return state
}
