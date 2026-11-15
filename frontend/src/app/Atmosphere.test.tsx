import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TABLE, EMPTY_FILTERS, useLibraryStore } from '../features/library/libraryStore'
import { usePlayerStore } from '../features/player/playerStore'
import { useQueueMetaStore } from '../features/player/queueMeta'
import { useUiStore } from '../features/player/uiStore'
import { useSettingsStore } from '../features/settings/useSettingsStore'
import { makeTrack, mockApi } from '../test/mockApi'
import App from './App'

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'load')
  useSettingsStore.getState().reset()
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: false, focusedTrackId: null, scope: null })
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  useUiStore.getState().reset()
})

async function start(prefs: Record<string, unknown> = {}) {
  const state = mockApi({ prefs, tracks: [makeTrack(1, { title: 'Aurora', artist: 'Ana', artwork_hash: 'a'.repeat(20) }), makeTrack(2, { title: 'Bruma' })] })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider>)
  await screen.findByRole('grid')
  act(() => {
    usePlayerStore.getState().playCollection(['t1', 't2'], 't1', { kind: 'library', label: 'Todas' })
    usePlayerStore.getState().report({ position: 3, duration: 120, status: 'playing' })
  })
  return state
}
const bar = () => screen.getByRole('contentinfo', { name: 'Reproductor' })
const openCinema = async () => {
  await userEvent.click(within(bar()).getByRole('button', { name: 'Abrir modo cine' }))
  return screen.findByRole('dialog', { name: 'Modo cine' })
}

describe('Atmosphere · Modo Cine', () => {
  it('añade la aurora y la entrada escalonada sin alterar la reproducción', async () => {
    const state = await start()
    const audio = document.querySelector('audio')
    const before = { uid: usePlayerStore.getState().currentUid, queue: usePlayerStore.getState().queue, src: audio?.getAttribute('src') }
    const cinema = await openCinema()
    expect(cinema.querySelector('.cinema-aurora')).not.toBeNull()
    expect(within(cinema).getByText('Escuchando ahora')).toBeInTheDocument()
    expect(await within(cinema).findByRole('heading', { level: 1, name: 'Aurora' }, { timeout: 3000 })).toBeInTheDocument()
    expect(document.querySelector('audio')).toBe(audio)
    const now = usePlayerStore.getState()
    expect({ uid: now.currentUid, queue: now.queue, src: document.querySelector('audio')?.getAttribute('src') }).toEqual(before)
    // Abrir Cine no guarda preferencias de Cine (la cola sí se guarda aparte, con debounce).
    expect(state.calls.some((c) => c.method === 'PUT' && c.url.pathname.endsWith('/cinema.settings'))).toBe(false)
  }, 10_000)

  it('calidad baja: sin capa aurora (solo gradientes estáticos de siempre)', async () => {
    await start({ 'cinema.settings': { quality: 'low' } })
    const cinema = await openCinema()
    await waitFor(() => expect(cinema.querySelector('.cinema-aurora')).toBeNull())
  })

  it('movimiento reducido de la cuenta: metadatos visibles al instante', async () => {
    await start({ 'cinema.settings': { reducedMotion: true } })
    const cinema = await openCinema()
    await waitFor(() => expect(cinema.querySelector('.cinema-scene')).toHaveAttribute('data-reduced-motion'))
    const title = await within(cinema).findByRole('heading', { level: 1, name: 'Aurora' })
    expect(title.style.opacity === '' || title.style.opacity === '1').toBe(true)
  })
})

describe('Obsidian + Aurora · reproductor', () => {
  it('el botón principal muestra el halo solo mientras suena', async () => {
    await start()
    const toggle = within(bar()).getByRole('button', { name: 'Pausar' })
    expect(toggle).toHaveClass('glow-playing')
    await userEvent.click(toggle)
    expect(within(bar()).getByRole('button', { name: 'Reproducir' })).not.toHaveClass('glow-playing')
  })
})

describe('Transición modo normal ↔ Modo Cine', () => {
  const shellOf = () => screen.getByRole('contentinfo', { name: 'Reproductor' }).parentElement!
  it('entra con fundido sobre la biblioteca y sale dejándola visible debajo, sin tocar el audio', async () => {
    await start()
    const audio = document.querySelector('audio')
    const queue = usePlayerStore.getState().queue
    const { useCinemaStore } = await import('../features/cinema/cinemaStore')
    act(() => useCinemaStore.getState().setOpen(true))
    await screen.findByRole('dialog', { name: 'Modo cine' })
    await waitFor(() => expect(shellOf()).toHaveAttribute('data-covered', 'true'), { timeout: 2000 })
    act(() => useCinemaStore.getState().setOpen(false))
    // Al cerrar, la biblioteca vuelve a pintarse al instante (se ve bajo el fundido de salida).
    expect(shellOf()).not.toHaveAttribute('data-covered')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Modo cine' })).not.toBeInTheDocument(), { timeout: 2000 })
    expect(document.querySelector('audio')).toBe(audio)
    expect(usePlayerStore.getState().queue).toBe(queue)
  }, 10_000)

  it('movimiento reducido: entrada y salida inmediatas', async () => {
    await start({ 'cinema.settings': { reducedMotion: true } })
    await waitFor(() => expect(document.documentElement.dataset.effects).toBe('off'))
    const { useCinemaStore } = await import('../features/cinema/cinemaStore')
    act(() => useCinemaStore.getState().setOpen(true))
    await screen.findByRole('dialog', { name: 'Modo cine' })
    await waitFor(() => expect(shellOf()).toHaveAttribute('data-covered', 'true'), { timeout: 500 })
  })
})

describe('Cola cinematográfica en Modo Cine', () => {
  it('Portada: inmersiva; Letras: compacta y discreta; con la siguiente canción real', async () => {
    await start()
    const cinema = await openCinema()
    const cover = cinema.querySelector('#cinema-view-cover')!
    expect(cover.querySelector('.cinema-upnext-immersive')).not.toBeNull()
    expect(await within(cover as HTMLElement).findByText('Bruma')).toBeInTheDocument()
    await userEvent.click(within(cinema).getByRole('tab', { name: 'Letras' }))
    expect(cinema.querySelector('#cinema-view-lyrics .cinema-upnext-compact')).not.toBeNull()
  })

  it('preferencia «Oculta»: sin vista de siguientes en ningún modo', async () => {
    await start({ 'cinema.settings': { upNext: 'hidden' } })
    const cinema = await openCinema()
    await waitFor(() => expect(cinema.querySelector('.cinema-upnext')).toBeNull())
  })

  it('movimiento reducido: la jerarquía cambia sin animaciones (siguiente → actual)', async () => {
    await start({ 'cinema.settings': { reducedMotion: true } })
    const cinema = await openCinema()
    await waitFor(() => expect(document.documentElement.dataset.effects).toBe('off'))
    await userEvent.click(within(cinema).getByRole('button', { name: 'Saltar a la siguiente canción' }))
    await within(cinema).findByRole('heading', { level: 1, name: 'Bruma' })
    expect(within(cinema.querySelector('#cinema-view-cover') as HTMLElement).getByRole('note')).toHaveTextContent('Fin de la cola')
  })
})
