import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TABLE, EMPTY_FILTERS, useLibraryStore } from '../features/library/libraryStore'
import { usePlayerStore } from '../features/player/playerStore'
import { useQueueMetaStore } from '../features/player/queueMeta'
import { useUiStore } from '../features/player/uiStore'
import { useSettingsStore } from '../features/settings/useSettingsStore'
import { makeLyrics, makeTrack, mockApi } from '../test/mockApi'
import App from './App'

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'load')
  useSettingsStore.getState().reset()
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: false, focusedTrackId: null })
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  useUiStore.getState().reset()
})

async function start(prefs: Record<string, unknown> = {}) {
  const state = mockApi({ prefs, tracks: [makeTrack(1, { codec: 'flac', bitrate_kbps: 920, sample_rate_hz: 44100, bits_per_sample: 16 }), makeTrack(2)], lyrics: { t1: makeLyrics('t1', {
    synced: true, content: '[00:05.00]Primera voz\n[00:05.00]Segunda voz\n[00:15.00]Más adelante',
    offset_ms: 500, lines: [{ time_ms: 5000, text: 'Primera voz' }, { time_ms: 5000, text: 'Segunda voz' }, { time_ms: 15000, text: 'Más adelante' }],
  }) } })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider>)
  await screen.findByRole('grid')
  act(() => {
    usePlayerStore.getState().playCollection(['t1', 't2'], 't1', { kind: 'library', label: 'Todas' })
    usePlayerStore.getState().setTrackSpeed('t1', 1.25)
    usePlayerStore.getState().report({ position: 6, duration: 180, status: 'playing' })
  })
  const launcher = within(screen.getByRole('contentinfo', { name: 'Reproductor' })).getByRole('button', { name: 'Abrir modo cine' })
  await userEvent.click(launcher)
  return { state, launcher, cinema: await screen.findByRole('dialog', { name: 'Modo cine' }) }
}

async function cinemaStyles() {
  // Vitest no carga CSS. Se aplica la hoja real para comprobar la cascada en jsdom;
  // el desplazamiento y la fase de la animación se verifican además en navegador.
  const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as { readFileSync: (p: string, enc: string) => string }
  const style = document.createElement('style')
  style.textContent = fs.readFileSync('src/features/cinema/cinema.css', 'utf8')
  document.head.append(style)
  return style
}

describe('Modo Cine', () => {
  it('conserva la flotación de la portada al cargar, sonar, pausar y reanudar', async () => {
    const style = await cinemaStyles()
    try {
      const { cinema } = await start({ 'cinema.settings': { quality: 'high', intensity: 'subtle' } })
      const tilt = cinema.querySelector<HTMLElement>('.cinema-art-stage > .cinema-tilt')!
      const animation = getComputedStyle(tilt).animation
      expect(animation).toContain('cinema-float')

      for (const state of [
        { status: 'loading', wantsPlay: true, playState: 'paused' },
        { status: 'playing', wantsPlay: true, playState: 'running' },
        { status: 'paused', wantsPlay: false, playState: 'paused' },
        { status: 'playing', wantsPlay: true, playState: 'running' },
      ] as const) {
        act(() => usePlayerStore.setState({ status: state.status, wantsPlay: state.wantsPlay }))
        const computed = getComputedStyle(tilt)
        // Quitar y volver a añadir la animación reinicia su fase y provoca el salto.
        expect(computed.animation, state.status).toBe(animation)
        expect(computed.animationPlayState, state.status).toBe(state.playState)
      }
    } finally { style.remove() }
  })

  it('la flotación comienza en la posición de reposo, sin un salto de tres píxeles', async () => {
    const style = await cinemaStyles()
    try {
      const float = Array.from(style.sheet!.cssRules).find((rule) => rule.type === CSSRule.KEYFRAMES_RULE && (rule as CSSKeyframesRule).name === 'cinema-float') as CSSKeyframesRule
      const first = Array.from(float.cssRules).find((rule) => (rule as CSSKeyframeRule).keyText.split(',').some((key) => key.trim() === '0%' || key.trim() === 'from')) as CSSKeyframeRule
      expect(first.style.transform).toBe('none')
    } finally { style.remove() }
  })

  it('entra en Portada, alterna letras conservando editor y audio, y restaura foco al salir', async () => {
    const { state, launcher, cinema } = await start()
    const audio = document.querySelector('audio')!
    const queue = usePlayerStore.getState().queue
    const uid = usePlayerStore.getState().currentUid
    const loadCalls = vi.mocked(HTMLMediaElement.prototype.load).mock.calls.length
    expect(within(cinema).getByRole('tab', { name: 'Portada' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(within(cinema).getByRole('tab', { name: 'Letras' }))
    const line = await within(cinema).findByRole('button', { name: /Ir a 0:05: Primera voz/ })
    expect(line).toHaveAttribute('aria-current', 'true')
    expect(within(cinema).getByRole('button', { name: /Ir a 0:05: Segunda voz/ })).toHaveAttribute('aria-current', 'true')
    const region = within(cinema).getByRole('region', { name: 'Texto de la letra' })
    await userEvent.click(within(cinema).getByText('Opciones de letra'))
    await userEvent.click(within(cinema).getByRole('button', { name: 'Importar o corregir letra' }))
    const editor = within(cinema).getByRole('textbox')
    await userEvent.clear(editor)
    await userEvent.type(editor, 'Borrador conservado')
    await userEvent.click(within(cinema).getByRole('tab', { name: 'Portada' }))
    await userEvent.click(within(cinema).getByRole('tab', { name: 'Letras' }))
    expect(within(cinema).getByRole('textbox')).toBe(editor)
    expect(editor).toHaveValue('Borrador conservado')
    expect(region.isConnected).toBe(false) // editor sustituye solo el texto, no el motor
    expect(document.querySelectorAll('audio')).toHaveLength(1)
    expect(document.querySelector('audio')).toBe(audio)
    expect(vi.mocked(HTMLMediaElement.prototype.load).mock.calls.length).toBe(loadCalls)
    expect(usePlayerStore.getState().queue).toBe(queue)
    expect(usePlayerStore.getState().currentUid).toBe(uid)
    expect(usePlayerStore.getState().position).toBe(6)
    expect(audio.playbackRate).toBe(1.25)
    expect(state.calls.filter((c) => c.url.pathname.endsWith('/lyrics/refresh'))).toHaveLength(0)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Modo cine' })).not.toBeInTheDocument())
    expect(launcher).toHaveFocus()
    expect(usePlayerStore.getState().wantsPlay).toBe(true)
  }, 10_000)

  it('busca una línea con el desfase E2 y conserva volumen, mute y velocidad', async () => {
    const { cinema } = await start()
    act(() => { usePlayerStore.getState().setVolume(0.37); usePlayerStore.getState().toggleMute() })
    await userEvent.click(within(cinema).getByRole('tab', { name: 'Letras' }))
    await userEvent.click(await within(cinema).findByRole('button', { name: /Ir a 0:15: Más adelante/ }))
    expect(document.querySelector('audio')!.currentTime).toBe(15.5)
    await userEvent.click(within(cinema).getByRole('tab', { name: 'Portada' }))
    const audio = document.querySelector('audio')!
    expect(audio.volume).toBe(0.37)
    expect(audio.muted).toBe(true)
    expect(audio.playbackRate).toBe(1.25)
    await userEvent.click(within(cinema).getByRole('button', { name: 'Salir del modo cine' }))
  })

  it('rechazo de pantalla completa conserva Cine y la reproducción', async () => {
    const { cinema } = await start()
    const original = HTMLElement.prototype.requestFullscreen
    HTMLElement.prototype.requestFullscreen = vi.fn().mockRejectedValue(new Error('Denied'))
    try {
      await userEvent.click(within(cinema).getByRole('button', { name: 'Pantalla completa' }))
      expect(await within(cinema).findByText(/No se pudo activar la pantalla completa/)).toBeVisible()
      expect(usePlayerStore.getState().wantsPlay).toBe(true)
      await userEvent.keyboard('{Escape}')
    } finally { HTMLElement.prototype.requestFullscreen = original }
  })

  it('la canción actual y la siguiente piden prioridad en la cola de metadatos', async () => {
    const { state } = await start()
    await waitFor(() => expect(state.calls.some((c) => c.url.pathname.endsWith('/prioritize') && (c.body as { track_ids: string[] }).track_ids.join() === 't1,t2')).toBe(true))
  })

  it('intensidad Desactivada apaga las transiciones en toda la app y se restaura', async () => {
    await start({ 'cinema.settings': { intensity: 'off' } })
    await waitFor(() => expect(document.documentElement.dataset.effects).toBe('off'))
    const cinema = screen.getByRole('dialog', { name: 'Modo cine' })
    await userEvent.click(within(cinema).getByRole('button', { name: 'Personalizar modo cine' }))
    await userEvent.selectOptions(within(cinema).getByRole('combobox', { name: 'Intensidad visual' }), 'subtle')
    await waitFor(() => expect(document.documentElement.dataset.effects).toBeUndefined())
  })

  it('al pasar a una canción sin portada no se ve el fondo de la anterior', async () => {
    mockApi({ tracks: [makeTrack(1, { artwork_hash: 'a'.repeat(20), artwork_state: 'present' }), makeTrack(2)] })
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider>)
    await screen.findByRole('grid')
    act(() => { usePlayerStore.getState().playCollection(['t1', 't2'], 't1', { kind: 'library', label: 'Todas' }) })
    await userEvent.click(within(screen.getByRole('contentinfo', { name: 'Reproductor' })).getByRole('button', { name: 'Abrir modo cine' }))
    const cinema = await screen.findByRole('dialog', { name: 'Modo cine' })
    const backdrop = await waitFor(() => { const img = cinema.querySelector<HTMLImageElement>('.cinema-backdrop'); expect(img).not.toBeNull(); return img! })
    fireEvent.load(backdrop)
    expect(backdrop).toHaveAttribute('data-loaded', 'true')
    act(() => { usePlayerStore.getState().next() })
    await within(cinema).findByRole('heading', { name: 'Canción 2' })
    for (const img of cinema.querySelectorAll('.cinema-backdrop')) expect(img).toHaveAttribute('data-loaded', 'false')
  })

  it('Ctrl+Mayús+F alterna Cine sin detener la canción ni mover la posición', async () => {
    const { cinema } = await start()
    const audio = document.querySelector('audio')!
    await userEvent.keyboard('{Control>}{Shift>}F{/Shift}{/Control}')
    await waitFor(() => expect(cinema).not.toBeInTheDocument())
    expect(usePlayerStore.getState().wantsPlay).toBe(true)
    expect(usePlayerStore.getState().position).toBe(6)
    expect(document.querySelector('audio')).toBe(audio)
    await userEvent.keyboard('{Control>}{Shift>}F{/Shift}{/Control}')
    expect(await screen.findByRole('dialog', { name: 'Modo cine' })).toBeInTheDocument()
  })

  it('abre en la vista inicial guardada y muestra la información técnica real', async () => {
    const { cinema } = await start({ 'cinema.settings': { initialMode: 'lyrics', showTech: true } })
    await waitFor(() => expect(within(cinema).getByRole('tab', { name: 'Letras' })).toHaveAttribute('aria-selected', 'true'))
    await userEvent.click(within(cinema).getByRole('tab', { name: 'Portada' }))
    expect(await within(cinema).findByLabelText('Información técnica')).toHaveTextContent('FLAC · 920 kbps · 44,1 kHz · 16 bit')
  })
})
