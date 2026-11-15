import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useCinemaStore } from '../features/cinema/cinemaStore'
import { lightnessFromPixels } from '../features/library/ambient'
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
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: false, focusedTrackId: null })
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  useUiStore.getState().reset()
  useCinemaStore.getState().reset()
})

const art = (i: number) => makeTrack(i, { artwork_hash: String(i).repeat(20), artwork_state: 'present' })

async function start(tracks = [art(1), art(2), art(3)], prefs: Record<string, unknown> = {}) {
  const state = mockApi({ tracks, prefs })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider>)
  await screen.findByRole('grid')
  act(() => { usePlayerStore.getState().playCollection(tracks.map((t) => t.id), tracks[0].id, { kind: 'library', label: 'Todas' }) })
  return state
}

describe('E4 · reproductor expandido', () => {
  it('aleatorio, repetición, volumen y velocidad comparten exactamente el estado del reproductor', async () => {
    await start()
    await userEvent.click(within(screen.getByRole('contentinfo', { name: 'Reproductor' })).getAllByRole('button', { name: 'Expandir reproductor' })[0])
    const dialog = await screen.findByRole('dialog', { name: 'Reproductor expandido' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Aleatorio' }))
    expect(usePlayerStore.getState().shuffle).toBe(true)
    expect(within(dialog).getByRole('button', { name: 'Aleatorio' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Repetición desactivada' }))
    expect(usePlayerStore.getState().repeat).not.toBe('off')
    act(() => usePlayerStore.getState().setVolume(0.3))
    expect(within(dialog).getByRole('slider', { name: 'Volumen' })).toHaveValue('0.3')
    await userEvent.click(within(dialog).getByRole('button', { name: /Velocidad:/ }))
    await userEvent.click(await screen.findByRole('button', { name: '1,5×' }))
    expect(usePlayerStore.getState().speedFor('t1')).toBe(1.5)
    // El título ya no se repite encima de las letras.
    expect(within(dialog).getAllByText('Canción 1')).toHaveLength(1)
  })

  it('al cerrar con Escape el foco vuelve al botón que lo abrió', async () => {
    await start()
    const button = within(screen.getByRole('contentinfo', { name: 'Reproductor' })).getAllByRole('button', { name: 'Expandir reproductor' })[0]
    button.focus()
    await userEvent.keyboard('{Enter}')
    await screen.findByRole('dialog', { name: 'Reproductor expandido' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(button).toHaveFocus())
  })

  it('«Más controles» es un desplegable accesible y el Modo cine se abre desde el expandido', async () => {
    await start()
    await userEvent.click(within(screen.getByRole('contentinfo', { name: 'Reproductor' })).getAllByRole('button', { name: 'Expandir reproductor' })[0])
    const dialog = await screen.findByRole('dialog', { name: 'Reproductor expandido' })
    const toggle = within(dialog).getByRole('button', { name: 'Más controles' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toHaveAttribute('data-open', 'true')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Abrir modo cine' }))
    expect(await screen.findByRole('dialog', { name: 'Modo cine' })).toBeInTheDocument()
    expect(useUiStore.getState().expandedPlayer).toBe(false)
  })
})

describe('E4 · fundido de portadas en Cine', () => {
  const layers = () => [...document.querySelectorAll('.cinema-art-layer')].map((l) => ({ leaving: l.hasAttribute('data-leaving'), img: l.querySelector('img')?.getAttribute('src') ?? 'vacía' }))

  it('cambios rápidos: nunca más de dos capas, y al final solo la portada actual', async () => {
    await start([art(1), art(2), art(3), art(4)])
    act(() => useCinemaStore.getState().setOpen(true))
    await screen.findByRole('dialog', { name: 'Modo cine' })
    for (let i = 0; i < 3; i++) {
      act(() => usePlayerStore.getState().next())
      expect(layers().length).toBeLessThanOrEqual(2)
    }
    await waitFor(() => expect(layers()).toHaveLength(1), { timeout: 2000 })
    expect(layers()[0].leaving).toBe(false)
    await waitFor(() => expect(layers()[0].img).toContain('/api/tracks/t4/'))
  })

  it('si la nueva canción no tiene portada, la anterior se funde y desaparece', async () => {
    await start([art(1), makeTrack(2)])
    act(() => useCinemaStore.getState().setOpen(true))
    const cinema = await screen.findByRole('dialog', { name: 'Modo cine' })
    await waitFor(() => expect(layers()[0].img).toContain('/api/tracks/t1/'))
    act(() => usePlayerStore.getState().next())
    expect(layers().find((l) => l.leaving)?.img).toContain('/api/tracks/t1/')
    await waitFor(() => expect(layers()).toEqual([{ leaving: false, img: 'vacía' }]), { timeout: 2000 })
    expect(within(cinema).getByRole('img', { name: 'Sin portada' })).toBeInTheDocument()
  })

  it('con animaciones reducidas el cambio es inmediato (una sola capa)', async () => {
    await start([art(1), art(2)], { 'cinema.settings': { reducedMotion: true } })
    act(() => useCinemaStore.getState().setOpen(true))
    await screen.findByRole('dialog', { name: 'Modo cine' })
    await waitFor(() => expect(document.querySelector('.cinema-scene')).toHaveAttribute('data-reduced-motion'))
    act(() => usePlayerStore.getState().next())
    expect(layers()).toHaveLength(1)
  })
})

describe('E4 · rendimiento y legibilidad', () => {
  it('con Cine abierto la interfaz de debajo deja de pintarse y vuelve al cerrar', async () => {
    await start()
    const shell = screen.getByRole('contentinfo', { name: 'Reproductor' }).parentElement!
    act(() => useCinemaStore.getState().setOpen(true))
    await screen.findByRole('dialog', { name: 'Modo cine' })
    // Durante la entrada (fundido) el shell sigue visible debajo; al cubrir, deja de pintarse.
    await waitFor(() => expect(shell).toHaveAttribute('data-covered', 'true'), { timeout: 2000 })
    expect(document.querySelectorAll('audio')).toHaveLength(1)
    act(() => useCinemaStore.getState().setOpen(false))
    await waitFor(() => expect(shell).not.toHaveAttribute('data-covered'))
  })

  it('la luminancia de la portada no depende de que tenga un tono dominante', () => {
    const px = (rgb: number[]) => new Uint8ClampedArray(Array.from({ length: 16 }, () => [...rgb, 255]).flat())
    expect(lightnessFromPixels(px([245, 245, 245]))).toBeGreaterThan(0.9)
    expect(lightnessFromPixels(px([10, 10, 12]))).toBeLessThan(0.1)
    expect(lightnessFromPixels(new Uint8ClampedArray(16))).toBe(0)
  })
})
