import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTrack } from '../../test/mockApi'
import SongEditor from './SongEditor'

const response = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('opening never searches or saves; only checked fields reach preview and confirmation is separate', async () => {
  const calls: { url: string; body: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (url.endsWith('/preview')) return response({ token: 'test-token', changes: { title: { before: 'Old', after: 'New' } }, cover: false, lines: [], target: 'drive' })
    if (url.endsWith('/confirm')) return response({ saved: true })
    return response({})
  }))
  render(<QueryClientProvider client={new QueryClient()}><SongEditor track={makeTrack(1, { title: 'Old' })} /></QueryClientProvider>)
  expect(calls).toHaveLength(0)
  const user = userEvent.setup()
  await user.clear(screen.getByRole('textbox', { name: 'Título' }))
  await user.type(screen.getByRole('textbox', { name: 'Título' }), 'New')
  await user.type(screen.getByRole('textbox', { name: 'Artista' }), 'Do not write')
  await user.click(screen.getByLabelText('Modificar título'))
  await user.click(screen.getByRole('button', { name: 'Revisar cambios' }))
  expect(await screen.findByRole('button', { name: 'Confirmar y guardar en Drive' })).toBeInTheDocument()
  expect(calls).toHaveLength(1)
  expect(calls[0].body).toEqual({ changes: { title: 'New' }, cover: null, target: 'drive' })
  await user.click(screen.getByRole('button', { name: 'Confirmar y guardar en Drive' }))
  await waitFor(() => expect(calls.some((c) => c.url.endsWith('/confirm'))).toBe(true))
  expect(await screen.findByRole('status')).toHaveTextContent('Cambios guardados')
})

it('allows editing only lyrics without altering any other fields', async () => {
  const calls: { url: string; body: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (url.endsWith('/preview')) return response({ token: 'lyric-token', changes: { lyrics: { before: null, after: '[00:01.00]Letra nueva' } }, cover: false, lines: [], target: 'drive' })
    if (url.endsWith('/confirm')) return response({ saved: true })
    return response({})
  }))
  render(<QueryClientProvider client={new QueryClient()}><SongEditor track={makeTrack(1, { title: 'Song', artist: 'Artist' })} /></QueryClientProvider>)
  const user = userEvent.setup()
  await user.click(screen.getByRole('tab', { name: /Letras/i }))
  const textarea = screen.getByLabelText('Contenido de la letra')
  await user.type(textarea, '[[00:01.00]Letra nueva')
  await user.click(screen.getByRole('button', { name: 'Revisar cambios' }))
  expect(calls).toHaveLength(1)
  expect(calls[0].body).toEqual({ changes: { lyrics: '[00:01.00]Letra nueva' }, cover: null, target: 'drive' })
})

it('allows selecting and editing only cover without altering tags', async () => {
  const calls: { url: string; body: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (url.includes('/editor/search?kind=metadata')) {
      return response([{ title: 'Song', artist: 'Artist', album: 'Album', genre: 'Rock', year: '2024', release_id: 'rel-123', score: 100 }])
    }
    if (url.includes('/editor/covers/rel-123')) {
      return response([{ release_id: 'rel-123', image_id: '456', label: 'Front cover', url: 'https://caa.test/front.jpg' }])
    }
    if (url.endsWith('/preview')) return response({ token: 'cover-token', changes: {}, cover: true, lines: [], target: 'drive' })
    return response({})
  }))
  render(<QueryClientProvider client={new QueryClient()}><SongEditor track={makeTrack(1, { title: 'Song', artist: 'Artist' })} /></QueryClientProvider>)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Buscar en MusicBrainz' }))
  await user.click(await screen.findByRole('button', { name: 'Ver portadas' }))
  await user.click(await screen.findByAltText('Front cover'))
  await user.click(screen.getByRole('button', { name: 'Revisar cambios' }))
  expect(calls.some((c) => c.url.endsWith('/preview'))).toBe(true)
  const previewCall = calls.find((c) => c.url.endsWith('/preview'))
  expect(previewCall?.body).toEqual({ changes: {}, cover: { release_id: 'rel-123', image_id: '456' }, target: 'drive' })
})

it('switches tabs smoothly between Etiquetas, Portada and Letras', async () => {
  render(<QueryClientProvider client={new QueryClient()}><SongEditor track={makeTrack(1, { title: 'Song' })} /></QueryClientProvider>)
  const user = userEvent.setup()
  const tagsTab = screen.getByRole('tab', { name: /Etiquetas/i })
  const coverTab = screen.getByRole('tab', { name: /Portada/i })
  const lyricsTab = screen.getByRole('tab', { name: /Letras/i })

  expect(tagsTab).toHaveAttribute('aria-selected', 'true')
  expect(coverTab).toHaveAttribute('aria-selected', 'false')

  await user.click(coverTab)
  expect(coverTab).toHaveAttribute('aria-selected', 'true')
  expect(tagsTab).toHaveAttribute('aria-selected', 'false')

  await user.click(lyricsTab)
  expect(lyricsTab).toHaveAttribute('aria-selected', 'true')
})

it('handles read-only drive connection and automatically falls back to local download', async () => {
  const calls: { url: string; body: unknown }[] = []
  let attempts = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (url.endsWith('/preview')) {
      attempts++
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (body.target === 'drive') {
        return new Response(JSON.stringify({ detail: 'Esta conexión es de solo lectura. Usa el modo Picker con permiso drive.file para autorizar este archivo, o edita una copia local.' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return response({ token: 'local-token', changes: { title: { before: 'Old', after: 'New' } }, cover: false, lines: [], target: 'local' })
    }
    return response({})
  }))

  render(<QueryClientProvider client={new QueryClient()}><SongEditor track={makeTrack(1, { title: 'Old' })} /></QueryClientProvider>)
  const user = userEvent.setup()
  await user.clear(screen.getByRole('textbox', { name: 'Título' }))
  await user.type(screen.getByRole('textbox', { name: 'Título' }), 'New')
  await user.click(screen.getByLabelText('Modificar título'))

  await user.click(screen.getByRole('button', { name: 'Revisar cambios' }))
  // Should catch the 403 read-only error, switch to local target and succeed
  expect(await screen.findByRole('button', { name: 'Confirmar y descargar' })).toBeInTheDocument()
  expect(attempts).toBe(2)
  expect(calls.some((c) => c.body && (c.body as { target?: string }).target === 'local')).toBe(true)
})

it('searches modular lyrics only on user request, displays candidates with badges, and loads candidate on selection', async () => {
  const calls: { url: string }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push({ url })
    if (url.includes('/api/editor/lyrics/search')) {
      return response([
        {
          title: 'Creep',
          artist: 'Radiohead',
          album: 'Pablo Honey',
          duration: 238.6,
          content: '[00:19.764]<00:19.764>When <00:20.105>you were',
          source: 'lrc.red',
          sync_type: 'word',
          match_score: 100,
          isrc: 'GBAYE9200070',
        },
        {
          title: 'Creep',
          artist: 'Radiohead',
          album: 'Pablo Honey',
          duration: 238.0,
          content: '[00:19.76]When you were here before',
          source: 'LRCLIB',
          sync_type: 'line',
          match_score: 95,
        },
      ])
    }
    if (url.endsWith('/editor/lyrics-preview')) {
      return response({
        lines: [
          { time_ms: 19764, text: 'When you were', words: [{ start_ms: 19764, end_ms: 20105, text: 'When ' }, { start_ms: 20105, end_ms: 20326, text: 'you were' }] },
        ],
      })
    }
    return response({})
  }))

  render(<QueryClientProvider client={new QueryClient()}><SongEditor track={makeTrack(1, { title: 'Creep', artist: 'Radiohead', duration_ms: 238640 })} /></QueryClientProvider>)
  const user = userEvent.setup()
  await user.click(screen.getByRole('tab', { name: /Letras/i }))

  // Search has NOT been executed on open
  expect(calls.some((c) => c.url.includes('/api/editor/lyrics/search'))).toBe(false)

  // Click search button
  await user.click(screen.getByRole('button', { name: 'Buscar letras' }))
  expect(calls.some((c) => c.url.includes('/api/editor/lyrics/search'))).toBe(true)

  // Candidates list is displayed with provider badges and sync badges
  expect(await screen.findByText('lrc.red')).toBeInTheDocument()
  expect(screen.getByText('✨ Palabra por palabra')).toBeInTheDocument()
  expect(screen.getByText('LRCLIB')).toBeInTheDocument()
  expect(screen.getByText('⏱️ Por línea')).toBeInTheDocument()
  expect(screen.getByText('GBAYE9200070')).toBeInTheDocument()
  expect(screen.getByText('100% coincidencia')).toBeInTheDocument()

  // Select the word-synced candidate
  await user.click(screen.getByRole('button', { name: /lrc\.red/ }))
  expect(screen.getByLabelText('Modificar letras')).toBeChecked()
  expect(screen.getByDisplayValue('[00:19.764]<00:19.764>When <00:20.105>you were')).toBeInTheDocument()
})

