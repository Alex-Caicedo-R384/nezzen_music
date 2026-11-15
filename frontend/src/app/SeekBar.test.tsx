import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

const TRACKS = [
  makeTrack(1, { title: 'Uno mp3', extension: 'mp3', codec: 'mp3', artwork_hash: 'a'.repeat(20) }),
  makeTrack(2, { title: 'Dos flac', extension: 'flac', codec: 'flac' }),
  makeTrack(3, { title: 'Tres' }),
]
async function start(prefs: Record<string, unknown> = {}) {
  const state = mockApi({ prefs, tracks: TRACKS })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider>)
  await screen.findByRole('grid')
  act(() => {
    usePlayerStore.getState().playCollection(['t1', 't2', 't3'], 't1', { kind: 'library', label: 'Todas' })
    usePlayerStore.getState().report({ position: 30, duration: 200, status: 'playing' })
  })
  return state
}
const bar = () => screen.getByRole('contentinfo', { name: 'Reproductor' })
const seekBar = (root: HTMLElement = bar()) => {
  const el = within(root).getByRole('slider', { name: 'Posición de la canción' })
  el.getBoundingClientRect = () => ({ left: 0, width: 400, top: 0, height: 28, right: 400, bottom: 28, x: 0, y: 0, toJSON() {} })
  return el
}

describe('WaveSeekBar en el reproductor', () => {
  it('refleja el progreso y los estados reales; el seek llega al único <audio>', async () => {
    await start()
    const s = seekBar()
    expect(s).toHaveAttribute('aria-valuenow', '30')
    expect(s).toHaveAttribute('data-state', 'playing')
    expect(s).toHaveAttribute('data-style', 'wave')
    fireEvent.pointerDown(s, { clientX: 300, button: 0 })
    fireEvent.pointerUp(s, { clientX: 300 })
    expect(document.querySelectorAll('audio')).toHaveLength(1)
    expect(document.querySelector('audio')!.currentTime).toBe(150)
    await userEvent.click(within(bar()).getByRole('button', { name: 'Pausar' }))
    act(() => usePlayerStore.getState().report({ status: 'paused' }))
    expect(seekBar()).toHaveAttribute('data-state', 'paused')
    act(() => usePlayerStore.getState().report({ status: 'loading' }))
    await userEvent.click(within(bar()).getByRole('button', { name: 'Reproducir' }))
    act(() => usePlayerStore.getState().report({ status: 'loading' }))
    // Esperas breves (cambio de canción con inicio precargado) no muestran «cargando».
    expect(seekBar()).not.toHaveAttribute('data-state', 'buffering')
    await waitFor(() => expect(seekBar()).toHaveAttribute('data-state', 'buffering'), { timeout: 1500 })
    act(() => usePlayerStore.getState().report({ status: 'playing' }))
    expect(seekBar()).toHaveAttribute('data-state', 'playing')
  }, 10_000)

  it('no altera cola, aleatorio, repetición ni velocidad por canción (MP3 → FLAC)', async () => {
    await start()
    act(() => { const p = usePlayerStore.getState(); p.toggleShuffle(); p.cycleRepeat(); p.setTrackSpeed('t1', 1.25) })
    const before = usePlayerStore.getState()
    const snapshot = { queue: before.queue, shuffle: before.shuffle, repeat: before.repeat, speeds: before.speeds }
    seekBar().focus()
    await userEvent.keyboard('{ArrowRight}{End}')
    const after = usePlayerStore.getState()
    expect({ queue: after.queue, shuffle: after.shuffle, repeat: after.repeat, speeds: after.speeds }).toEqual(snapshot)
    // Cambio de canción (de MP3 a FLAC): la barra vuelve al inicio de la nueva.
    act(() => { usePlayerStore.getState().playUid(after.queue.find((q) => q.id === 't2')!.uid); usePlayerStore.getState().report({ position: 0, duration: 310 }) })
    expect(document.querySelector('audio')!.getAttribute('src')).toBe('/api/tracks/t2/stream')
    expect(seekBar()).toHaveAttribute('aria-valuemax', '310')
    expect(seekBar()).toHaveAttribute('aria-valuenow', '0')
    expect(usePlayerStore.getState().speeds.t1).toBe(1.25)
  })

  it('mismo componente en expandido y Modo Cine (portada y letras)', async () => {
    await start()
    await userEvent.click(within(bar()).getByRole('button', { name: 'Expandir reproductor' }))
    const exp = await screen.findByRole('dialog', { name: 'Reproductor expandido' })
    expect(seekBar(exp)).toHaveAttribute('aria-valuenow', '30')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Reproductor expandido' })).not.toBeInTheDocument())
    await userEvent.click(within(bar()).getByRole('button', { name: 'Abrir modo cine' }))
    const cinema = await screen.findByRole('dialog', { name: 'Modo cine' })
    expect(cinema.querySelector('.cinema-progress .nz-seek')).not.toBeNull()
    await userEvent.click(within(cinema).getByRole('tab', { name: 'Letras' }))
    expect(seekBar(cinema)).toHaveAttribute('data-state', 'playing')
  })

  it('alternar Clásica/Ondulada no reinicia la reproducción y se guarda en la cuenta', async () => {
    const state = await start()
    const audio = document.querySelector('audio')!
    const loads = vi.mocked(HTMLMediaElement.prototype.load).mock.calls.length
    act(() => { useSettingsStore.getState().setProgressStyle('classic'); useSettingsStore.getState().setWaveIntensity('intense') })
    expect(seekBar()).toHaveAttribute('data-style', 'classic')
    expect(document.querySelector('audio')).toBe(audio)
    expect(vi.mocked(HTMLMediaElement.prototype.load).mock.calls.length).toBe(loads)
    expect(usePlayerStore.getState().position).toBe(30)
    await waitFor(() => expect(state.prefs['ui.appearance']).toMatchObject({ progressStyle: 'classic', waveIntensity: 'intense' }), { timeout: 2000 })
  })

  it('preferencias antiguas sin estos campos: Ondulada + Media sin perder lo demás', async () => {
    await start({ 'ui.appearance': { theme: 'contrast', density: 'compact' } })
    await waitFor(() => expect(useSettingsStore.getState().theme).toBe('contrast'))
    const s = useSettingsStore.getState()
    expect([s.progressStyle, s.waveIntensity, s.density]).toEqual(['wave', 'medium', 'compact'])
    expect(document.documentElement.dataset.theme).toBe('contrast')
    expect(seekBar()).toHaveAttribute('data-style', 'wave')
  })

  it('movimiento reducido de la cuenta: sin bucle de animación, seek intacto', async () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame')
    await start({ 'cinema.settings': { reducedMotion: true } })
    await waitFor(() => expect(document.documentElement.dataset.effects).toBe('off'))
    raf.mockClear()
    act(() => usePlayerStore.getState().report({ position: 31 }))
    await new Promise((r) => setTimeout(r, 50))
    expect(raf.mock.calls.length).toBe(0)
    const s = seekBar()
    fireEvent.pointerDown(s, { clientX: 100, button: 0, pointerType: 'touch' })
    fireEvent.pointerUp(s, { clientX: 100, pointerType: 'touch' })
    expect(document.querySelector('audio')!.currentTime).toBe(50)
  })

  it('Apariencia ofrece estilo e intensidad', async () => {
    await start()
    act(() => useSettingsStore.getState().setProgressStyle('wave'))
    const { AppearanceDialog } = await import('../features/settings/AppearanceDialog')
    render(<AppearanceDialog open onOpenChange={() => {}} />)
    const dlg = await screen.findByRole('dialog', { name: 'Apariencia' })
    await userEvent.click(within(within(dlg).getByRole('radiogroup', { name: 'Intensidad de ondulación' })).getByRole('radio', { name: 'Suave' }))
    expect(useSettingsStore.getState().waveIntensity).toBe('soft')
    await userEvent.click(within(within(dlg).getByRole('radiogroup', { name: 'Estilo de barra de progreso' })).getByRole('radio', { name: 'Clásica' }))
    expect(useSettingsStore.getState().progressStyle).toBe('classic')
    expect(within(dlg).queryByRole('radiogroup', { name: 'Intensidad de ondulación' })).not.toBeInTheDocument()
  })
})

describe('Volumen hasta 200 %', () => {
  it('por encima de 100 %: el elemento al máximo nativo, el resto amplificado; se guarda en la cuenta', async () => {
    const state = await start()
    const slider = within(bar()).getByRole('slider', { name: 'Volumen' })
    expect(slider).toHaveAttribute('max', '2')
    fireEvent.change(slider, { target: { value: '1.5' } })
    expect(usePlayerStore.getState().volume).toBe(1.5)
    expect(document.querySelector('audio')!.volume).toBe(1)
    expect(slider).toHaveAttribute('aria-valuetext', '150 % (amplificado)')
    expect(within(bar()).getByText('150%')).toBeInTheDocument()
    // Retén: cerca de 100 % se queda en 100 % exacto (volumen nativo, sin amplificar).
    fireEvent.change(slider, { target: { value: '1.03' } })
    expect(usePlayerStore.getState().volume).toBe(1)
    fireEvent.change(slider, { target: { value: '0.4' } })
    expect(document.querySelector('audio')!.volume).toBeCloseTo(0.4)
    fireEvent.change(slider, { target: { value: '1.8' } })
    await waitFor(() => expect(JSON.stringify(state.prefs)).toContain('"volume":1.8'), { timeout: 3000 })
    act(() => usePlayerStore.getState().setVolume(9))
    expect(usePlayerStore.getState().volume).toBe(2)
  })

  it('Modo Cine usa el mismo control de 0 a 200 %', async () => {
    await start()
    await userEvent.click(within(bar()).getByRole('button', { name: 'Abrir modo cine' }))
    const cinema = await screen.findByRole('dialog', { name: 'Modo cine' })
    const v = within(cinema).getByRole('slider', { name: 'Volumen' })
    expect(v).toHaveAttribute('max', '2')
    fireEvent.change(v, { target: { value: '1.25' } })
    expect(usePlayerStore.getState().volume).toBe(1.25)
  })
})

describe('Panel derecho redimensionable', () => {
  it('más ancho por defecto, se ajusta con el teclado desde su borde y respeta los límites', async () => {
    await start()
    const { RIGHT_PANEL_DEFAULT, RIGHT_PANEL_MAX, RIGHT_PANEL_MIN } = await import('../features/settings/useSettingsStore')
    expect(useSettingsStore.getState().rightPanelWidth).toBe(RIGHT_PANEL_DEFAULT)
    const handle = screen.getByRole('separator', { name: 'Redimensionar panel de detalles' })
    handle.focus()
    await userEvent.keyboard('{ArrowLeft}') // borde izquierdo: hacia la izquierda crece
    expect(useSettingsStore.getState().rightPanelWidth).toBe(RIGHT_PANEL_DEFAULT + 16)
    act(() => useSettingsStore.getState().setRightPanelWidth(9999))
    expect(useSettingsStore.getState().rightPanelWidth).toBe(RIGHT_PANEL_MAX)
    act(() => useSettingsStore.getState().setRightPanelWidth(10))
    expect(useSettingsStore.getState().rightPanelWidth).toBe(RIGHT_PANEL_MIN)
    expect(screen.getByRole('complementary', { name: 'Panel de detalles' }).parentElement).toHaveStyle({ width: `${RIGHT_PANEL_MIN}px` })
  })
})
