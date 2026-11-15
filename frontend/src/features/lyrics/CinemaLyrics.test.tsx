import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeLyrics, makeTrack, mockApi } from '../../test/mockApi'
import { usePlayerStore } from '../player/playerStore'
import { useQueueMetaStore } from '../player/queueMeta'
import { LyricsContent } from './LyricsContent'
import { CINEMA_LINE_OPACITY, CINEMA_LINE_OPACITY_IDLE } from './lineOpacity'

const appearance = { font: 'serif' as const, fontSize: 42, align: 'left' as const, highlight: 0.9, lineSpacing: 1.8, autoScroll: true }
const synced = () => makeLyrics('t1', {
  synced: true, source: 'lrc_file', offset_ms: 500,
  content: '[00:01]Inicio\n[00:02.50]Segunda\n[00:02.50]Otra voz\n[00:05]Final',
  lines: [{ time_ms: 1000, text: 'Inicio' }, { time_ms: 2500, text: 'Segunda' }, { time_ms: 2500, text: 'Otra voz' }, { time_ms: 5000, text: 'Final' }],
})

function setup(active = true, customAppearance = appearance, onAutoScrollChange = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const content = (visible: boolean) => <QueryClientProvider client={qc}><LyricsContent accountId="alice" trackId="t1" variant="cinema" active={visible} appearance={customAppearance} onAutoScrollChange={onAutoScrollChange} /></QueryClientProvider>
  const view = render(content(active))
  return { ...view, qc, content, onAutoScrollChange }
}

beforeEach(() => {
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  useQueueMetaStore.getState().prime([makeTrack(1)])
  usePlayerStore.getState().playCollection(['t1'], 't1', { kind: 'library', label: 'Prueba' })
})

describe('letras inmersivas E3', () => {
  it('suspende el scroll oculto y vuelve a centrar al regresar sin resolver de nuevo la letra', async () => {
    const state = mockApi({ lyrics: { t1: synced() } })
    const view = setup(false)
    await screen.findByText('Sincronizada por línea')
    const region = screen.getByRole('region', { name: 'Texto de la letra' })
    const scroll = vi.spyOn(region, 'scrollTo')
    act(() => usePlayerStore.getState().report({ position: 3 }))
    expect(scroll).not.toHaveBeenCalled()
    view.rerender(view.content(true))
    expect(scroll).toHaveBeenCalledTimes(1)
    view.rerender(view.content(false))
    act(() => usePlayerStore.getState().report({ position: 5.5 }))
    view.rerender(view.content(true))
    expect(scroll).toHaveBeenCalledTimes(2)
    expect(state.calls.filter((call) => call.url.pathname.endsWith('/lyrics') && call.method === 'GET')).toHaveLength(1)
  })

  it('mantiene el seguimiento manual suspendido al alternar portada y letras', async () => {
    mockApi({ lyrics: { t1: synced() } })
    const view = setup()
    await screen.findByText('Sincronizada por línea')
    const region = screen.getByRole('region', { name: 'Texto de la letra' })
    fireEvent.wheel(region)
    const scroll = vi.spyOn(region, 'scrollTo')
    view.rerender(view.content(false))
    act(() => usePlayerStore.getState().report({ position: 3 }))
    view.rerender(view.content(true))
    expect(screen.getByRole('button', { name: 'Seguir canción' })).toHaveAttribute('aria-pressed', 'false')
    expect(scroll).not.toHaveBeenCalled()
  })

  it('conserva el borrador al ocultarse y permite guardarlo en la misma pista al volver', async () => {
    const state = mockApi({ lyrics: { t1: makeLyrics('t1', { content: 'Original' }) } })
    const view = setup()
    await screen.findByText('Texto sin sincronizar')
    await userEvent.click(screen.getByText('Opciones de letra'))
    await userEvent.click(screen.getByRole('button', { name: 'Importar o corregir letra' }))
    fireEvent.change(screen.getByLabelText('Contenido de la letra'), { target: { value: 'Borrador conservado' } })
    view.rerender(view.content(false))
    view.rerender(view.content(true))
    expect(screen.getByLabelText('Contenido de la letra')).toHaveValue('Borrador conservado')
    await userEvent.click(screen.getByRole('button', { name: 'Revisar letra para Drive' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Confirmar y guardar en Drive' }))
    await waitFor(() => expect(state.lyrics.t1.content).toBe('Borrador conservado'))
  })

  it('usa tiempo de audio, grupos y desfase existentes sin cambiar pausa ni velocidad al buscar', async () => {
    mockApi({ lyrics: { t1: synced() } })
    setup()
    const second = await screen.findByRole('button', { name: 'Ir a 0:02: Segunda' })
    const other = screen.getByRole('button', { name: 'Ir a 0:02: Otra voz' })
    act(() => {
      usePlayerStore.getState().pause()
      usePlayerStore.getState().setTrackSpeed('t1', 1.5)
      usePlayerStore.getState().report({ position: 3, duration: 60 })
    })
    expect(second).toHaveAttribute('aria-current', 'true')
    expect(other).toHaveAttribute('aria-current', 'true')
    await userEvent.click(second)
    expect(usePlayerStore.getState().position).toBe(3)
    expect(usePlayerStore.getState().wantsPlay).toBe(false)
    expect(usePlayerStore.getState().speedFor('t1')).toBe(1.5)
  })

  it('activa el seguimiento mediante el ajuste de cine sin modificar los ajustes E2', async () => {
    const state = mockApi({ lyrics: { t1: synced() } })
    const view = setup(true, { ...appearance, autoScroll: false })
    await screen.findByText('Sincronizada por línea')
    const follow = screen.getByRole('button', { name: 'Seguir canción' })
    expect(follow).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(follow)
    expect(view.onAutoScrollChange).toHaveBeenCalledWith(true)
    expect(state.calls.filter((call) => call.method === 'PUT' && call.url.pathname.includes('lyrics.settings'))).toHaveLength(0)
    const region = screen.getByRole('region', { name: 'Texto de la letra' })
    expect(region).toHaveStyle({ fontSize: '42px', textAlign: 'left', lineHeight: '1.8' })
    expect(screen.queryByText('Ajustes de letras')).not.toBeInTheDocument()
  })

  it('ofrece importación real al faltar letras y no simula sincronización en texto plano', async () => {
    mockApi({ lyrics: { t1: makeLyrics('t1', { status: 'none', content: null, source: 'none' }) } })
    const view = setup()
    await screen.findByText('Sin letras disponibles')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Importar o corregir letra' })).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Importar o corregir letra' }))
    fireEvent.change(screen.getByLabelText('Contenido de la letra'), { target: { value: 'Texto plano\nOtra línea' } })
    await userEvent.click(screen.getByRole('button', { name: 'Revisar letra para Drive' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Confirmar y guardar en Drive' }))
    await screen.findByTestId('lyrics-text')
    act(() => usePlayerStore.getState().report({ position: 3 }))
    expect(screen.queryByRole('button', { name: 'Seguir canción' })).not.toBeInTheDocument()
    expect(screen.getByTestId('lyrics-text').textContent).toBe('Texto plano\nOtra línea')
    expect(view.container.querySelector('[aria-current]')).toBeNull()
  })
  it('gradúa las líneas por distancia a la activa (voces simultáneas incluidas)', async () => {
    mockApi({ lyrics: { t1: synced() } })
    setup()
    await screen.findByText('Sincronizada por línea')
    act(() => usePlayerStore.getState().report({ position: 3 }))
    const line = (text: string) => screen.getByRole('button', { name: new RegExp(text) })
    await waitFor(() => expect(line('Segunda')).toHaveAttribute('aria-current', 'true'))
    expect(line('Segunda')).toHaveAttribute('data-distance', '0')
    expect(line('Otra voz')).toHaveAttribute('data-distance', '0')
    expect(line('Inicio')).toHaveAttribute('data-distance', '1')
    expect(line('Final')).toHaveAttribute('data-distance', '2')
    expect(screen.getByRole('region', { name: 'Texto de la letra' })).toHaveAttribute('data-synced', 'true')
  })

  it('ninguna línea de Cine baja de 0,55 de opacidad (legibilidad)', async () => {
    expect(Math.min(...CINEMA_LINE_OPACITY, CINEMA_LINE_OPACITY_IDLE)).toBeGreaterThanOrEqual(0.55)
    mockApi({ lyrics: { t1: synced() } })
    setup()
    await screen.findByText('Sincronizada por línea')
    for (const position of [0, 3, 6]) {
      act(() => usePlayerStore.getState().report({ position }))
      for (const button of screen.getAllByRole('button', { name: /^Ir a/ })) {
        expect(Number(button.style.getPropertyValue('--line-o'))).toBeGreaterThanOrEqual(0.55)
      }
    }
  })
})

 it('identifica tiempos por palabra en cine sin confundirlos con enriquecimiento', async () => {
  mockApi({ lyrics: { t1: makeLyrics('t1', { synced: true, content: '[00:01]<00:01>Hola', lines: [{ time_ms: 1000, text: 'Hola', words: [{ start_ms: 1000, end_ms: 2000, text: 'Hola' }] }] }) } })
  setup()
  expect(await screen.findByText('Palabra por palabra')).toBeInTheDocument()
  act(() => usePlayerStore.getState().report({ position: 1.5 }))
  expect(screen.getByText('Hola')).toHaveClass('nz-word')
})

it('permite concentrarse en la letra sin cambiar la canción ni el seguimiento manual', async () => {
  mockApi({ lyrics: { t1: synced() } })
  setup()
  const region = await screen.findByRole('region', { name: 'Texto de la letra' })
  fireEvent.wheel(region)
  const uid = usePlayerStore.getState().currentUid
  const focus = screen.getByRole('button', { name: 'Solo letras' })
  await userEvent.click(focus)
  expect(focus).toHaveAttribute('aria-pressed', 'true')
  expect(region.closest('.cinema-lyrics')).toHaveAttribute('data-focus', 'true')
  expect(screen.getByRole('button', { name: 'Seguir canción' })).toHaveAttribute('aria-pressed', 'false')
  expect(usePlayerStore.getState().currentUid).toBe(uid)
  await userEvent.click(focus)
  expect(focus).toHaveAttribute('aria-pressed', 'false')
})
