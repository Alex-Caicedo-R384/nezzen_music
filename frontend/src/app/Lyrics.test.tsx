import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TABLE, EMPTY_FILTERS, useLibraryStore } from '../features/library/libraryStore'
import { usePlayerStore } from '../features/player/playerStore'
import { useQueueMetaStore } from '../features/player/queueMeta'
import { useUiStore } from '../features/player/uiStore'
import { useSettingsStore } from '../features/settings/useSettingsStore'
import { makeLyrics, makeTrack, mockApi } from '../test/mockApi'
import type { ScanJob } from '../types/api'
import App from './App'

function renderApp() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><App /></QueryClientProvider>)
  return qc
}

beforeEach(() => {
  useSettingsStore.getState().reset()
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: false, focusedTrackId: null, locate: null, reveal: false })
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  useUiStore.setState({ rightTab: 'details', detailsDrawer: false, queueDrawer: false })
})
afterEach(() => vi.unstubAllGlobals())

const library = () => mockApi({ tracks: [makeTrack(1), makeTrack(2)], lyrics: { t1: makeLyrics('t1', { content: 'Letra de la canción actual' }), t2: makeLyrics('t2', { content: 'Letra de la seleccionada' }) } })

describe('superficies de letras', () => {
  it('la pestaña sigue la actual y el reproductor expandido abre y cierra sin cambiar cola ni audio', async () => {
    library()
    renderApp()
    await screen.findByRole('grid')
    act(() => {
      useLibraryStore.getState().focusTrack('t2')
      usePlayerStore.getState().playCollection(['t1', 't2'], 't1', { kind: 'library', label: 'Todas' })
    })
    const currentUid = usePlayerStore.getState().currentUid
    const queue = usePlayerStore.getState().queue
    const audio = screen.getByTestId('nz-audio')
    await userEvent.click(screen.getByRole('tab', { name: 'Letras' }))
    expect(await screen.findByText('Letra de la canción actual')).toBeInTheDocument()
    expect(screen.queryByText('Letra de la seleccionada')).not.toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('contentinfo', { name: 'Reproductor' })).getByRole('button', { name: 'Expandir reproductor' }))
    const expanded = await screen.findByRole('dialog', { name: 'Reproductor expandido' })
    expect(await within(expanded).findByText('Letra de la canción actual')).toBeInTheDocument()
    expect(document.querySelectorAll('audio')).toHaveLength(1)
    expect(screen.getByTestId('nz-audio')).toBe(audio)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Reproductor expandido' })).not.toBeInTheDocument())
    expect(usePlayerStore.getState().currentUid).toBe(currentUid)
    expect(usePlayerStore.getState().queue).toBe(queue)
    expect(usePlayerStore.getState().wantsPlay).toBe(true)
  })

  it('sin actual permite consultar la seleccionada sin iniciar reproducción', async () => {
    library()
    renderApp()
    await screen.findByRole('grid')
    act(() => useLibraryStore.getState().focusTrack('t2'))
    await userEvent.click(screen.getByRole('tab', { name: 'Letras' }))
    expect(await screen.findByText('Letra de la seleccionada')).toBeInTheDocument()
    expect(usePlayerStore.getState().queue).toEqual([])
  })

  it('en móvil abre las letras en un drawer accesible sin un segundo motor de audio', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width: 1023px'), media: q, addEventListener() {}, removeEventListener() {} }))
    library()
    renderApp()
    await screen.findByRole('grid')
    act(() => usePlayerStore.getState().playCollection(['t1'], 't1', { kind: 'library', label: 'Todas' }))
    await userEvent.click(within(screen.getByRole('contentinfo', { name: 'Reproductor' })).getByRole('button', { name: 'Letras' }))
    const drawer = await screen.findByRole('dialog', { name: 'Letras de la canción' })
    expect(await within(drawer).findByText('Letra de la canción actual')).toBeInTheDocument()
    expect(document.querySelectorAll('audio')).toHaveLength(1)
    await userEvent.keyboard('{Escape}')
    expect(usePlayerStore.getState().current()?.id).toBe('t1')
  })

  it('el enriquecimiento actualiza letras ya abiertas desde SQLite sin alterar la reproducción', async () => {
    const state = library()
    state.lyrics.t1 = makeLyrics('t1', { status: 'none', content: null, source: 'none' })
    const qc = renderApp()
    await screen.findByRole('grid')
    act(() => usePlayerStore.getState().playCollection(['t1', 't2'], 't1', { kind: 'library', label: 'Todas' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Letras' }))
    await screen.findByText('Sin letras disponibles')
    const queue = usePlayerStore.getState().queue
    state.lyrics.t1 = makeLyrics('t1', { content: 'Letra incrustada recién leída' })
    state.auto = { state: 'running', cursor: 1, updated_ids: ['t1'] }
    await qc.refetchQueries({ queryKey: ['enrichment-auto'] })
    expect(await screen.findByText('Letra incrustada recién leída')).toBeInTheDocument()
    expect(usePlayerStore.getState().queue).toBe(queue)
    expect(usePlayerStore.getState().current()?.id).toBe('t1')
    expect(state.calls.filter((c) => c.url.pathname.endsWith('/lyrics/refresh'))).toHaveLength(0)
  })

  it('el panel lateral oculto en móvil no carga letras mientras el drawer está cerrado', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width: 1023px'), media: q, addEventListener() {}, removeEventListener() {} }))
    const state = library()
    renderApp()
    await screen.findByRole('grid')
    await act(async () => {
      useLibraryStore.getState().focusTrack('t1')
      useUiStore.getState().setRightTab('lyrics')
    })
    expect(state.calls.filter((c) => c.url.pathname.includes('/lyrics'))).toHaveLength(0)
  })

  it.each(['completed', 'partial'] as const)('una sincronización %s relee la caché tras cambiar nombre y carpeta aunque el enriquecimiento esté desactivado', async (status) => {
    const state = library()
    state.auto = { enabled: false, state: 'disabled' }
    state.lyrics.t1 = makeLyrics('t1', { source: 'lrc_file', content: 'Letra del archivo anterior' })
    const qc = renderApp()
    await screen.findByRole('grid')
    act(() => usePlayerStore.getState().playCollection(['t1'], 't1', { kind: 'library', label: 'Todas' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Letras' }))
    await screen.findByText('Letra del archivo anterior')
    const queue = usePlayerStore.getState().queue
    state.job = {
      id: 'scan1', status: 'running', mode: 'incremental', phase: 'discovering', files_seen: 2,
      files_added: 0, files_updated: 0, files_unchanged: 2, files_missing: 0, errors_count: 0,
      errors: [], folder_ids: ['f1'], folders_done: 0, current_folder_id: 'f1', current_dir: 'Música',
      dirs_seen: 1, api_calls: 1, started_utc: '2026-10-17T12:00:00Z', finished_utc: null, message: null,
    } satisfies ScanJob
    await act(async () => { await qc.refetchQueries({ queryKey: ['scan', 'current'] }) })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Estado de sincronización' })).toHaveTextContent('2 archivos'))
    state.tracks[0] = { ...state.tracks[0], filename: 'Renombrada.mp3', parent_external_id: 'NuevaCarpeta' }
    state.lyrics.t1 = makeLyrics('t1', { status: 'not_loaded', source: null, content: null })
    state.lyricsRefresh.t1 = makeLyrics('t1', { source: 'lrc_file', content: 'Letra del archivo renombrado' })
    state.job = { ...(state.job as Record<string, unknown>), status, files_updated: 1 }
    await act(async () => { await qc.refetchQueries({ queryKey: ['scan', 'current'] }) })
    expect(await screen.findByText('Letra del archivo renombrado')).toBeInTheDocument()
    expect(screen.queryByText('Letra del archivo anterior')).not.toBeInTheDocument()
    expect(usePlayerStore.getState().queue).toBe(queue)
    expect(state.calls.filter((c) => c.url.pathname.endsWith('/lyrics/refresh'))).toHaveLength(1)
  })

  it('descarta el GET anterior en vuelo y lee una sola vez la caché posterior a sync entre todos sus observadores', async () => {
    const state = library()
    state.auto = { enabled: false, state: 'disabled' }
    state.lyrics.t1 = makeLyrics('t1', { source: 'lrc_file', content: 'Payload anterior a sync' })
    state.job = {
      id: 'scan2', status: 'running', mode: 'incremental', phase: 'discovering', files_seen: 2,
      files_added: 0, files_updated: 0, files_unchanged: 2, files_missing: 0, errors_count: 0,
      errors: [], folder_ids: ['f1'], folders_done: 0, current_folder_id: 'f1', current_dir: 'Música',
      dirs_seen: 1, api_calls: 1, started_utc: '2026-10-17T12:00:00Z', finished_utc: null, message: null,
    } satisfies ScanJob
    const baseFetch = globalThis.fetch
    let completeOld!: () => void
    let first = true
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/tracks/t1/lyrics' && (!init?.method || init.method === 'GET') && first) {
        first = false
        const old = await baseFetch(input, init)
        await new Promise<void>((resolve) => { completeOld = resolve })
        return old // imita una respuesta ya recibida que termina después de la sync
      }
      return baseFetch(input, init)
    })
    const qc = renderApp()
    await screen.findByRole('grid')
    act(() => usePlayerStore.getState().playCollection(['t1'], 't1', { kind: 'library', label: 'Todas' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Letras' }))
    await waitFor(() => expect(completeOld).toBeTypeOf('function'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Estado de sincronización' })).toHaveTextContent('2 archivos'))
    state.lyrics.t1 = makeLyrics('t1', { source: 'lrc_file', content: 'Payload posterior a sync' })
    state.job = { ...(state.job as ScanJob), status: 'completed', files_updated: 1 }
    await act(async () => { await qc.refetchQueries({ queryKey: ['scan', 'current'] }) })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Estado de sincronización' })).not.toHaveTextContent('2 archivos'))
    await act(async () => completeOld())
    expect(await screen.findByText('Payload posterior a sync')).toBeInTheDocument()
    expect(screen.queryByText('Payload anterior a sync')).not.toBeInTheDocument()
    expect(state.calls.filter((c) => c.method === 'GET' && c.url.pathname === '/api/tracks/t1/lyrics')).toHaveLength(2)
    expect(state.calls.filter((c) => c.url.pathname.endsWith('/lyrics/refresh'))).toHaveLength(0)
  })
})
