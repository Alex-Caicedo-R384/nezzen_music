import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Segmented } from '../components/ui/controls'
import { DURATION, presence, resolveMotionPolicy } from '../lib/motion'
import { DEFAULT_TABLE, EMPTY_FILTERS, useLibraryStore } from '../features/library/libraryStore'
import { usePlayerStore } from '../features/player/playerStore'
import { useQueueMetaStore } from '../features/player/queueMeta'
import { useUiStore } from '../features/player/uiStore'
import { useSettingsStore } from '../features/settings/useSettingsStore'
import { makeTrack, mockApi } from '../test/mockApi'
import App from './App'

/** matchMedia controlable: permite cambiar `prefers-reduced-motion` con la app abierta. */
function controllableMedia(initialReduced = false) {
  let reduced = initialReduced
  const lists = new Set<{ q: string; fns: Set<() => void>; matches: boolean }>()
  vi.stubGlobal('matchMedia', (q: string) => {
    const entry = {
      q, fns: new Set<() => void>(),
      get matches() { return /prefers-reduced-motion/.test(q) ? reduced : false },
      media: q,
      addEventListener(_: string, fn: () => void) { entry.fns.add(fn) },
      removeEventListener(_: string, fn: () => void) { entry.fns.delete(fn) },
    }
    lists.add(entry)
    return entry
  })
  return (next: boolean) => {
    reduced = next
    act(() => { for (const l of lists) if (/prefers-reduced-motion/.test(l.q)) l.fns.forEach((f) => f()) })
  }
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'load')
  useSettingsStore.getState().reset()
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: false, focusedTrackId: null, scope: null })
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  useUiStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

const TRACKS = [1, 2, 3, 4].map((i) => makeTrack(i, { title: `Canción ${i}`, artist: `Artista ${i}`, artwork_hash: String(i).repeat(20) }))

async function start(prefs: Record<string, unknown> = {}) {
  const state = mockApi({ prefs, tracks: TRACKS })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider>)
  await screen.findByRole('grid')
  return state
}
const bar = () => screen.getByRole('contentinfo', { name: 'Reproductor' })
const playAll = () => act(() => {
  usePlayerStore.getState().playCollection(['t1', 't2', 't3', 't4'], 't1', { kind: 'library', label: 'Todas' })
  usePlayerStore.getState().report({ position: 12, duration: 180, status: 'playing' })
})

describe('Política de movimiento', () => {
  it('el sistema y la cuenta reducen; ninguna preferencia anula al sistema', () => {
    const base = { systemReduced: false, accountReduced: false, intensity: 'subtle', quality: 'auto', lowEnd: false } as const
    expect(resolveMotionPolicy(base)).toEqual({ instant: false, lite: false, distance: 6 })
    expect(resolveMotionPolicy({ ...base, intensity: 'immersive' }).distance).toBe(10)
    expect(resolveMotionPolicy({ ...base, systemReduced: true, intensity: 'immersive' }).instant).toBe(true)
    expect(resolveMotionPolicy({ ...base, accountReduced: true }).instant).toBe(true)
    expect(resolveMotionPolicy({ ...base, intensity: 'off' }).instant).toBe(true)
    expect(resolveMotionPolicy({ ...base, quality: 'low' })).toEqual({ instant: false, lite: true, distance: 0 })
    expect(resolveMotionPolicy({ ...base, lowEnd: true }).lite).toBe(true)
    expect(resolveMotionPolicy({ ...base, lowEnd: true, quality: 'high' }).lite).toBe(false)
  })

  it('movimiento reducido: sin recorrido ni duración, también en la opacidad', () => {
    const t = presence({ instant: true, lite: false, distance: 0 }, 'sheet')
    expect(t.initial).toBe(false)
    expect(t.transition).toEqual({ duration: 0 })
    const lite = presence({ instant: false, lite: true, distance: 0 }, 'sheet')
    expect(lite.initial).toEqual({ opacity: 0 })
  })

  it('los tiempos de TS coinciden con los tokens --motion-* del CSS', async () => {
    // Vitest no procesa CSS (?raw llega vacío): se lee el archivo fuente tal cual.
    const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as { readFileSync: (p: string, enc: string) => string }
    const css = fs.readFileSync('src/styles/index.css', 'utf8') // cwd: frontend/
    const token = (name: string) => Number(new RegExp(`--motion-${name}:\\s*(\\d+)ms`).exec(css)?.[1])
    for (const [name, seconds] of Object.entries(DURATION)) expect(token(name), name).toBe(Math.round(seconds * 1000))
    expect(css).toMatch(/--ease-out:\s*cubic-bezier\(0\.16, 1, 0\.3, 1\)/)
  })

  it('se puede activar y desactivar el movimiento reducido del sistema con la app abierta', async () => {
    const setReduced = controllableMedia(false)
    await start()
    await waitFor(() => expect(document.documentElement.dataset.effects).toBeUndefined())
    setReduced(true)
    await waitFor(() => expect(document.documentElement.dataset.effects).toBe('off'))
    setReduced(false)
    await waitFor(() => expect(document.documentElement.dataset.effects).toBeUndefined())
  })

  it('el movimiento reducido de la cuenta se respeta sin tocar sus preferencias', async () => {
    controllableMedia(false)
    const state = await start({ 'cinema.settings': { reducedMotion: true } })
    await waitFor(() => expect(document.documentElement.dataset.effects).toBe('off'))
    expect(state.calls.some((c) => c.method === 'PUT' && c.url.pathname.endsWith('/cinema.settings'))).toBe(false)
  })
})

describe('Reproductor animado', () => {
  it('cambios rápidos de canción: como máximo dos capas de portada y el mismo <audio>', async () => {
    controllableMedia(false)
    await start()
    playAll()
    const audio = document.querySelector('audio')
    for (let i = 0; i < 3; i++) act(() => { usePlayerStore.getState().next() })
    expect(await within(bar()).findByText('Canción 4')).toBeInTheDocument()
    // Saliente (inert, aria-hidden) + actual: nunca más de una capa saliente.
    expect(bar().querySelectorAll('[inert]').length).toBeLessThanOrEqual(1)
    expect(document.querySelectorAll('audio')).toHaveLength(1)
    expect(document.querySelector('audio')).toBe(audio)
    // El título de la canción anterior no queda en el árbol accesible.
    expect(within(bar()).queryByText('Canción 3')).not.toBeInTheDocument()
  })

  it('con movimiento reducido el cambio es inmediato, sin capa saliente', async () => {
    controllableMedia(true)
    await start()
    playAll()
    act(() => { usePlayerStore.getState().next() })
    await within(bar()).findByText('Canción 2')
    expect(bar().querySelectorAll('[inert]')).toHaveLength(0)
  })

  it('el icono animado refleja el estado real y el botón conserva su etiqueta', async () => {
    controllableMedia(false)
    await start()
    playAll()
    const toggle = within(bar()).getByRole('button', { name: 'Pausar' })
    await userEvent.click(toggle)
    expect(within(bar()).getByRole('button', { name: 'Reproducir' })).toBe(toggle)
    expect(usePlayerStore.getState().wantsPlay).toBe(false)
    // El icono vive en un wrapper aria-hidden; el foco sigue en el botón.
    expect(toggle.querySelector('[aria-hidden]')).not.toBeNull()
    expect(toggle).toHaveFocus()
  })

  it('el expandido entra y sale con animación sin alterar cola, posición, velocidad ni audio', async () => {
    controllableMedia(false)
    await start()
    playAll()
    act(() => { usePlayerStore.getState().setTrackSpeed('t1', 1.5); usePlayerStore.getState().setVolume(0.4) })
    const before = { queue: usePlayerStore.getState().queue, uid: usePlayerStore.getState().currentUid, pos: usePlayerStore.getState().position }
    const audio = document.querySelector('audio')
    const loads = vi.mocked(HTMLMediaElement.prototype.load).mock.calls.length
    const opener = within(bar()).getByRole('button', { name: 'Expandir reproductor' })
    await userEvent.click(opener)
    const dialog = await screen.findByRole('dialog', { name: 'Reproductor expandido' })
    expect(within(dialog).getByRole('heading', { name: 'Canción 1' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Reproductor expandido' })).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
    const s = usePlayerStore.getState()
    expect([s.queue, s.currentUid, s.position, s.speeds.t1, s.volume]).toEqual([before.queue, before.uid, before.pos, 1.5, 0.4])
    expect(document.querySelector('audio')).toBe(audio)
    expect(vi.mocked(HTMLMediaElement.prototype.load).mock.calls.length).toBe(loads)
  })

  it('abrir y cerrar rápido el expandido no deja paneles duplicados', async () => {
    controllableMedia(false)
    await start()
    playAll()
    for (let i = 0; i < 4; i++) act(() => { useUiStore.getState().setExpandedPlayer(i % 2 === 0) })
    act(() => { useUiStore.getState().setExpandedPlayer(true) })
    await screen.findByRole('dialog', { name: 'Reproductor expandido' })
    await waitFor(() => expect(document.querySelectorAll('.nz-expanded')).toHaveLength(1))
  })
})

describe('Menús, diálogos y navegación', () => {
  it('el menú de velocidad abre animado, Escape lo cierra y devuelve el foco', async () => {
    controllableMedia(false)
    await start()
    playAll()
    const trigger = within(bar()).getByRole('button', { name: /^Velocidad/ })
    await userEvent.click(trigger)
    const menu = await screen.findByRole('menu')
    expect(menu.className).toMatch(/origin-\[var\(--radix-dropdown-menu-content-transform-origin\)\]/)
    await userEvent.click(within(menu).getByRole('button', { name: '1,5×' }))
    expect(usePlayerStore.getState().speeds.t1).toBe(1.5)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  })

  it('el menú contextual de una fila abre y se cierra con Escape', async () => {
    controllableMedia(false)
    await start()
    const row = within(screen.getByRole('grid')).getByText('Canción 2').closest('[role="row"]')!
    await userEvent.pointer({ keys: '[MouseRight]', target: row })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').length).toBeGreaterThan(0)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  })

  it('la navegación mueve un único indicador activo y la vista entra sin duplicarse', async () => {
    controllableMedia(false)
    await start()
    const nav = screen.getByRole('navigation', { name: 'Biblioteca' })
    await userEvent.click(within(nav).getByRole('button', { name: /^Álbumes$/ }))
    await screen.findByRole('list', { name: 'Álbumes' })
    expect(within(nav).getByRole('button', { name: /^Álbumes$/ })).toHaveAttribute('aria-current', 'page')
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    expect(document.querySelectorAll('main [data-view]')).toHaveLength(1)
    expect(document.querySelector('main [data-view]')).toHaveAttribute('data-view', 'albums')
    expect(screen.queryByRole('grid')).not.toBeInTheDocument()
  })

  it('las pestañas del panel lateral cambian con teclado y un solo indicador', async () => {
    controllableMedia(false)
    await start()
    const tabs = screen.getByRole('tablist', { name: 'Panel lateral' })
    await userEvent.click(within(tabs).getByRole('tab', { name: /Cola/ }))
    expect(within(tabs).getByRole('tab', { name: /Cola/ })).toHaveAttribute('aria-selected', 'true')
    expect(tabs.querySelectorAll('[aria-hidden].absolute')).toHaveLength(1)
  })
})

describe('Control segmentado', () => {
  it('un solo indicador por grupo, que sigue a la opción elegida', async () => {
    function Harness() {
      const [v, setV] = useState<'a' | 'b'>('a')
      return <><Segmented label="Uno" value={v} onChange={setV} options={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]} />
        <Segmented label="Dos" value="a" onChange={() => {}} options={[{ id: 'a', label: 'X' }, { id: 'b', label: 'Y' }]} /></>
    }
    render(<Harness />)
    const one = screen.getByRole('radiogroup', { name: 'Uno' })
    await userEvent.click(within(one).getByRole('radio', { name: 'B' }))
    expect(within(one).getByRole('radio', { name: 'B' })).toHaveAttribute('aria-checked', 'true')
    expect(one.querySelectorAll('.nz-segment-active')).toHaveLength(1)
    expect(within(one).getByRole('radio', { name: 'B' }).querySelector('.nz-segment-active')).not.toBeNull()
    expect(screen.getByRole('radiogroup', { name: 'Dos' }).querySelectorAll('.nz-segment-active')).toHaveLength(1)
  })
})
