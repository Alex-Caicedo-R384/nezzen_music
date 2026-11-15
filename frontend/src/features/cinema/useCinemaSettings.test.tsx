import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { mockApi } from '../../test/mockApi'
import { sanitizeCinemaSettings, useCinemaSettings } from './useCinemaSettings'

afterEach(() => vi.unstubAllGlobals())

function setup(accountId = 'alice') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  return { qc, ...renderHook(({ accountId }) => useCinemaSettings(accountId), { initialProps: { accountId }, wrapper }) }
}

it('normaliza valores corruptos y limita los rangos visuales', () => {
  expect(sanitizeCinemaSettings({ font: 'other', fontSize: 200, align: 'other', highlight: 0, lineSpacing: 20, idleSeconds: -1, autoScroll: false, showArtwork: false, showNext: false }))
    .toMatchObject({ font: 'sans', fontSize: 72, align: 'left', highlight: 0.55, lineSpacing: 2.2, idleSeconds: 0, autoScroll: false, showArtwork: false, showNext: false })
  expect(sanitizeCinemaSettings({ fontSize: NaN, highlight: Infinity })).toMatchObject({ fontSize: 44, highlight: 0.85 })
})

it('calidad e intensidad son independientes y tienen valores por defecto seguros', () => {
  expect(sanitizeCinemaSettings({})).toMatchObject({ quality: 'auto', intensity: 'subtle' })
  expect(sanitizeCinemaSettings({ quality: 'high', intensity: 'off' })).toMatchObject({ quality: 'high', intensity: 'off' })
  expect(sanitizeCinemaSettings({ quality: 'ultra', intensity: 'max' })).toMatchObject({ quality: 'auto', intensity: 'subtle' })
})

it('valida las preferencias visuales de portada, ambiente y visualizador', () => {
  expect(sanitizeCinemaSettings({})).toMatchObject({ initialMode: 'cover', ambient: 0.7, blur: 0.5, coverSize: 1, visualizer: false, visualizerStyle: 'bars', sensitivity: 1, showTech: false, reducedMotion: false })
  expect(sanitizeCinemaSettings({ initialMode: 'lyrics', ambient: 5, blur: -2, coverSize: 9, visualizer: true, visualizerStyle: 'wave', sensitivity: 0, showTech: true, reducedMotion: true }))
    .toMatchObject({ initialMode: 'lyrics', ambient: 1, blur: 0, coverSize: 1.15, visualizer: true, visualizerStyle: 'wave', sensitivity: 0.5, showTech: true, reducedMotion: true })
  expect(sanitizeCinemaSettings({ initialMode: 'mixed', visualizerStyle: 'random', visualizer: 'yes' })).toMatchObject({ initialMode: 'cover', visualizerStyle: 'bars', visualizer: false })
})

it('espera la hidratación inicial y conserva ajustes guardados al aplicar un cambio temprano', async () => {
  const state = mockApi({ prefs: { 'cinema.settings': { font: 'serif', align: 'right', fontSize: 38 } } })
  const baseFetch = globalThis.fetch
  let release!: () => void
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/cinema.settings') && (!init?.method || init.method === 'GET')) await new Promise<void>((resolve) => { release = resolve })
    return baseFetch(input, init)
  })
  const { result } = setup()
  act(() => { void result.current.update({ fontSize: 56 }) })
  expect(result.current.ready).toBe(false)
  await act(async () => release())
  await waitFor(() => expect(result.current.settings).toMatchObject({ font: 'serif', fontSize: 56, align: 'right' }))
  await waitFor(() => expect(state.prefs['cinema.settings']).toMatchObject({ font: 'serif', fontSize: 56, align: 'right' }))
})

it('serializa guardados rápidos y conserva el último ajuste', async () => {
  const state = mockApi()
  const baseFetch = globalThis.fetch
  let release!: () => void
  let first = true
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/cinema.settings') && init?.method === 'PUT' && first) {
      first = false
      await new Promise<void>((resolve) => { release = resolve })
    }
    return baseFetch(input, init)
  })
  const { result, qc } = setup()
  await waitFor(() => expect(result.current.ready).toBe(true))
  await act(async () => { await result.current.update({ fontSize: 48 }) })
  await act(async () => { await result.current.update({ fontSize: 60, showArtwork: false }) })
  await waitFor(() => expect(result.current.settings).toMatchObject({ fontSize: 60, showArtwork: false }))
  expect(state.prefs['cinema.settings']).toBeUndefined()
  await act(async () => release())
  await waitFor(() => expect(state.prefs['cinema.settings']).toMatchObject({ fontSize: 60, showArtwork: false }))
  await act(async () => { await qc.invalidateQueries({ queryKey: ['cinema-settings', 'alice'] }) })
  expect(result.current.settings.fontSize).toBe(60)
})

it('cancela una lectura tardía para que no sobrescriba la edición posterior', async () => {
  mockApi({ prefs: { 'cinema.settings': { fontSize: 38 } } })
  const baseFetch = globalThis.fetch
  const { result, qc } = setup()
  await waitFor(() => expect(result.current.settings.fontSize).toBe(38))
  let release!: () => void
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/cinema.settings') && (!init?.method || init.method === 'GET')) {
      const snapshot = await baseFetch(input, init)
      await new Promise<void>((resolve) => { release = resolve })
      return snapshot
    }
    return baseFetch(input, init)
  })
  let refetch!: Promise<void>
  act(() => { refetch = qc.invalidateQueries({ queryKey: ['cinema-settings', 'alice'] }) })
  await waitFor(() => expect(release).toBeTypeOf('function'))
  await act(async () => { await result.current.update({ fontSize: 56 }) })
  await waitFor(() => expect(result.current.settings.fontSize).toBe(56))
  await act(async () => { release(); await refetch })
  expect(result.current.settings.fontSize).toBe(56)
})

it('no ejecuta escrituras en cola después de cambiar de cuenta', async () => {
  const state = mockApi()
  const baseFetch = globalThis.fetch
  let release!: () => void
  let first = true
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/cinema.settings') && init?.method === 'PUT' && first) {
      first = false
      await new Promise<void>((resolve) => { release = resolve })
    }
    return baseFetch(input, init)
  })
  const { result, rerender } = setup()
  await waitFor(() => expect(result.current.ready).toBe(true))
  await act(async () => { await result.current.update({ fontSize: 48 }) })
  await act(async () => { await result.current.update({ fontSize: 60 }) })
  rerender({ accountId: 'bob' })
  await waitFor(() => expect(result.current.ready).toBe(true))
  expect(result.current.settings.fontSize).toBe(44)
  await act(async () => release())
  await waitFor(() => expect(state.prefs['cinema.settings']).toMatchObject({ fontSize: 48 }))
  await new Promise((resolve) => setTimeout(resolve, 25))
  expect(state.calls.filter((c) => c.method === 'PUT')).toHaveLength(1)
  expect(result.current.settings.fontSize).toBe(44)
})

it('muestra el error de guardado sin descartar la elección y permite reintentar', async () => {
  const state = mockApi()
  const baseFetch = globalThis.fetch
  let failing = true
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT' && failing) return Promise.resolve(new Response(JSON.stringify({ detail: 'No se pudo guardar' }), { status: 500 }))
    return baseFetch(input, init)
  })
  const { result } = setup()
  await waitFor(() => expect(result.current.ready).toBe(true))
  await act(async () => { await result.current.update({ align: 'center' }) })
  await waitFor(() => expect(result.current.error).toBeInstanceOf(Error))
  expect(result.current.settings.align).toBe('center')
  failing = false
  await act(async () => { await result.current.update({ showNext: false }) })
  await waitFor(() => expect(state.prefs['cinema.settings']).toMatchObject({ align: 'center', showNext: false }))
  await waitFor(() => expect(result.current.error).toBeNull())
})

it('no muestra un error de guardado de otra cuenta', async () => {
  mockApi()
  const baseFetch = globalThis.fetch
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => init?.method === 'PUT'
    ? Promise.resolve(new Response(JSON.stringify({ detail: 'Fallo de Alice' }), { status: 500 }))
    : baseFetch(input, init))
  const { result, rerender } = setup()
  await waitFor(() => expect(result.current.ready).toBe(true))
  await act(async () => { await result.current.update({ fontSize: 48 }) })
  await waitFor(() => expect(result.current.error).toBeInstanceOf(Error))
  rerender({ accountId: 'bob' })
  await waitFor(() => expect(result.current.ready).toBe(true))
  expect(result.current.error).toBeNull()
})
