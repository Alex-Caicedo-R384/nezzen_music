import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TABLE, EMPTY_FILTERS, useLibraryStore } from '../features/library/libraryStore'
import { usePlayerStore } from '../features/player/playerStore'
import { useQueueMetaStore } from '../features/player/queueMeta'
import { useUiStore } from '../features/player/uiStore'
import { useSettingsStore } from '../features/settings/useSettingsStore'
import { makeTrack, mockApi } from '../test/mockApi'
import App from './App'

beforeEach(() => {
  useSettingsStore.getState().reset()
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: false, focusedTrackId: null, scope: null })
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  useUiStore.getState().reset()
})

const audio = () => document.querySelector('audio')!
/** Simula el error de Chromium con tramas MP3 dañadas en `atSec`. */
function decodeError(atSec: number, current = atSec) {
  const a = audio()
  Object.defineProperty(a, 'error', { configurable: true, get: () => ({ code: 3, message: `PIPELINE_ERROR_DECODE: malformed stream: mpa: huffman decode overrun, at {timestamp=${Math.round(atSec * 1e6)} duration=24000}` }) })
  Object.defineProperty(a, 'duration', { configurable: true, get: () => 211.68 })
  a.currentTime = current
  fireEvent.error(a)
  Object.defineProperty(a, 'error', { configurable: true, get: () => null })
}

async function start(streamStatus = 206) {
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load')
  mockApi({ tracks: [makeTrack(1, { title: 'Re:make' }), makeTrack(2, { title: 'Otra' })], streamStatus })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider>)
  await screen.findByRole('grid')
  act(() => usePlayerStore.getState().playCollection(['t1', 't2'], 't1', { kind: 'library', label: 'Todas' }))
  await waitFor(() => expect(audio().getAttribute('src')).toBe('/api/tracks/t1/stream'))
  return load
}

describe('Recuperación ante tramas de audio dañadas', () => {
  it('si Drive confirma que la canción actual ya no está disponible, la quita y sigue la cola', async () => {
    await start(410)
    Object.defineProperty(audio(), 'error', { configurable: true, get: () => ({ code: 2, message: 'network' }) })
    fireEvent.error(audio())
    await waitFor(() => expect(usePlayerStore.getState().current()?.id).toBe('t2'))
    expect(usePlayerStore.getState().queue.map((q) => q.id)).toEqual(['t2'])
    expect(usePlayerStore.getState().error).toBeNull()
    expect(usePlayerStore.getState().wantsPlay).toBe(true)
  })

  it('reanuda justo después del punto roto, en la misma canción y sin error ni tocar la cola', async () => {
    const load = await start()
    const queue = usePlayerStore.getState().queue
    const before = load.mock.calls.length
    decodeError(0.384, 0.01)
    expect(load.mock.calls.length).toBe(before + 1) // misma fuente recargada
    fireEvent.loadedMetadata(audio())
    expect(audio().currentTime).toBeCloseTo(0.984, 2) // 0,384 + 0,6
    const s = usePlayerStore.getState()
    expect([s.current()?.id, s.error, s.wantsPlay, s.queue]).toEqual(['t1', null, true, queue])
  })

  it('daño continuo cerca del final: la canción se da por terminada y sigue la cola', async () => {
    await start()
    decodeError(201.96, 201.9)
    fireEvent.loadedMetadata(audio())
    decodeError(202.92, 202.56) // falla otra vez justo tras reanudar
    await waitFor(() => expect(usePlayerStore.getState().current()?.id).toBe('t2'))
    expect(usePlayerStore.getState().error).toBeNull()
  })

  it('con «repetir canción», el daño final vuelve a empezar la misma', async () => {
    await start()
    act(() => { usePlayerStore.getState().cycleRepeat(); usePlayerStore.getState().cycleRepeat() })
    decodeError(211.5, 211.4)
    fireEvent.loadedMetadata(audio())
    expect(usePlayerStore.getState().current()?.id).toBe('t1')
    expect(audio().currentTime).toBe(0)
  })

  it('tras 4 recuperaciones en la misma canción se muestra el diagnóstico habitual', async () => {
    await start()
    for (const t of [10, 40, 80, 120]) { decodeError(t); fireEvent.loadedMetadata(audio()) }
    expect(usePlayerStore.getState().error).toBeNull()
    decodeError(160)
    await waitFor(() => expect(usePlayerStore.getState().error).toMatch(/decodificar|diagnóstico/))
    expect(usePlayerStore.getState().wantsPlay).toBe(false)
  })

  it('otros errores (red, Drive) no se tratan como tramas dañadas', async () => {
    const load = await start()
    const before = load.mock.calls.length
    Object.defineProperty(audio(), 'error', { configurable: true, get: () => ({ code: 2, message: 'network' }) })
    fireEvent.error(audio())
    expect(load.mock.calls.length).toBe(before)
    await waitFor(() => expect(usePlayerStore.getState().status).toBe('error'))
  })
})
