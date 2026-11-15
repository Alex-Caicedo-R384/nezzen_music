import { api } from '../../lib/api'
import type { LyricLine } from '../../types/api'

export type Tag = 'title' | 'artist' | 'album' | 'genre' | 'year'
export type Changes = Partial<Record<Tag | 'lyrics', string>>
export interface Candidate extends Record<Tag, string> { release_id: string | null; score: number }
export interface Cover { release_id: string; image_id: string; label: string; url: string }
export interface LyricCandidate {
  title: string
  artist: string
  album: string
  duration: number
  content: string
  source: string
  sync_type?: 'word' | 'line' | 'plain'
  match_score?: number
  isrc?: string | null
}
export interface SearchLyricsParams {
  q?: string
  title?: string
  artist?: string
  album?: string
  duration?: number
  isrc?: string | null
  provider?: string | null
}
export interface Preview { token: string; changes: Record<string, { before: unknown; after: string }>; cover: boolean; lines: LyricLine[]; target: 'drive' | 'local' }
export const searchTags = (q: string) => api<Candidate[]>(`/api/editor/search?kind=metadata&q=${encodeURIComponent(q)}`)
export const searchLyrics = (q: string) => api<LyricCandidate[]>(`/api/editor/search?kind=lyrics&q=${encodeURIComponent(q)}`)
export const searchLyricsModular = (params: SearchLyricsParams) => {
  const query = new URLSearchParams()
  if (params.q) query.set('q', params.q)
  if (params.title) query.set('title', params.title)
  if (params.artist) query.set('artist', params.artist)
  if (params.album) query.set('album', params.album)
  if (params.duration) query.set('duration', String(params.duration))
  if (params.isrc) query.set('isrc', params.isrc)
  if (params.provider) query.set('provider', params.provider)
  return api<LyricCandidate[]>(`/api/editor/lyrics/search?${query.toString()}`)
}
export const searchCovers = (id: string) => api<Cover[]>(`/api/editor/covers/${encodeURIComponent(id)}`)
export const previewLyrics = (content: string) => api<{ lines: LyricLine[] }>('/api/editor/lyrics-preview', { method: 'POST', body: JSON.stringify({ content }) })
export const previewEdit = (id: string, changes: Changes, cover: Cover | null, target: 'drive' | 'local') => api<Preview>(`/api/tracks/${id}/edit/preview`, {
  method: 'POST', body: JSON.stringify({ changes, cover: cover ? { release_id: cover.release_id, image_id: cover.image_id } : null, target }),
})
export const discardPreview = (token: string) => api<void>(`/api/editor/preview/${token}`, { method: 'DELETE' })
export const confirmEdit = (id: string, token: string) => api<{ saved: boolean }>(`/api/tracks/${id}/edit/confirm`, { method: 'POST', body: JSON.stringify({ token, confirmed: true }) })
export async function editLocal(id: string, token: string, file?: File | null, defaultExt: string = 'mp3', originalName: string = 'audio'): Promise<void> {
  const extension = file ? file.name.split('.').pop()?.toLowerCase() : defaultExt
  const response = await fetch(`/api/tracks/${id}/edit/local?token=${encodeURIComponent(token)}&confirmed=true&extension=${extension}`, {
    method: 'POST', headers: { 'X-Nezzen-CSRF': '1', ...(file ? { 'Content-Type': 'application/octet-stream' } : {}) }, body: file ?? undefined, credentials: 'same-origin',
  })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new Error(typeof error?.detail === 'string' ? error.detail : 'No se pudo editar el archivo local.')
  }
  const url = URL.createObjectURL(await response.blob())
  const a = document.createElement('a')
  const downloadName = file ? file.name.replace(/\.(mp3|flac)$/i, '-editado.$1') : `${originalName}-editado.${extension}`
  a.href = url; a.download = downloadName; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export const searchWordLyrics = (title: string, artist: string, album: string, duration: number) => api<LyricCandidate[]>(`/api/editor/word-lyrics?${new URLSearchParams({ title, artist, album, duration: String(duration) })}`)
