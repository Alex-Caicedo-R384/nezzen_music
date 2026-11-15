import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioEngine } from './AudioEngine'
import { usePlayerStore } from './playerStore'
import { useQueueMetaStore } from './queueMeta'
import { makeTrack, mockApi } from '../../test/mockApi'

const player = () => usePlayerStore.getState()
const audio = () => document.querySelector('audio')!
const deferred = () => {
  let resolve!: () => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

beforeEach(() => {
  player().reset()
  useQueueMetaStore.getState().clear()
  const tracks = [makeTrack(1), makeTrack(2), makeTrack(3)]
  mockApi({ tracks })
  useQueueMetaStore.getState().prime(tracks)
  player().replaceQueue(tracks.map(t => t.id))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('Cambio de pista: solo la orden vigente puede afectar al audio', () => {
  it('un rechazo tardío de play de la pista anterior no pausa ni marca error en la última', async () => {
    const first = deferred(), last = deferred()
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockReturnValueOnce(first.promise).mockReturnValue(last.promise)
    render(<AudioEngine />)
    act(() => player().next())
    expect(audio().getAttribute('src')).toBe('/api/tracks/t2/stream')
    await act(async () => { last.resolve(); await last.promise })
    await act(async () => { first.reject(new DOMException('Recurso anterior', 'NotSupportedError')); await Promise.resolve() })
    expect(player().wantsPlay).toBe(true)
    expect(player().status).not.toBe('error')
    expect(player().current()?.id).toBe('t2')
  })

  it('una promesa anterior resuelta tras pausar no cambia el volumen ni programa una rampa', async () => {
    const first = deferred()
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockReturnValue(first.promise)
    const raf = vi.fn(() => 1)
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubEnv('MODE', 'development')
    render(<AudioEngine />)
    act(() => player().pause())
    const volume = audio().volume
    raf.mockClear()
    await act(async () => { first.resolve(); await first.promise })
    expect(raf).not.toHaveBeenCalled()
    expect(audio().volume).toBe(volume)
    expect(player().wantsPlay).toBe(false)
  })

  it('un timestamp de frame anterior al inicio nunca lleva la rampa fuera del volumen permitido', async () => {
    vi.stubEnv('MODE', 'development')
    vi.spyOn(performance, 'now').mockReturnValue(1000)
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    render(<AudioEngine />)
    await act(async () => { await Promise.resolve() })
    expect(frames.length).toBeGreaterThan(0)
    expect(() => frames.shift()!(500)).not.toThrow()
    expect(audio().volume).toBeGreaterThanOrEqual(0)
    expect(audio().volume).toBeLessThanOrEqual(player().volume)
  })

  it('tres Next seguidos terminan en la última fuente sin esperar metadatos ni persistencia', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => new Promise(() => {}))
    render(<AudioEngine />)
    act(() => { player().next(); player().next() })
    expect(audio().getAttribute('src')).toBe('/api/tracks/t3/stream')
    expect(document.querySelectorAll('audio')).toHaveLength(1)
    expect(player().current()?.id).toBe('t3')
  })

  it.each(['nexttrack', 'previoustrack'] as const)('una tecla y MediaSession %s producen un solo cambio', (action) => {
    const handlers = new Map<string, MediaSessionActionHandler>()
    vi.stubGlobal('navigator', { ...navigator, mediaSession: {
      setActionHandler: (name: string, handler: MediaSessionActionHandler | null) => {
        if (handler) handlers.set(name, handler)
        else handlers.delete(name)
      }, setPositionState: vi.fn(),
    } })
    const tracks = [1, 2, 3, 4, 5].map(n => makeTrack(n))
    useQueueMetaStore.getState().prime(tracks)
    player().replaceQueue(tracks.map(t => t.id))
    player().next()
    player().next()
    render(<AudioEngine />)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: action === 'nexttrack' ? 'MediaTrackNext' : 'MediaTrackPrevious', cancelable: true }))
      handlers.get(action)!({ action })
    })
    expect(player().current()?.id).toBe(action === 'nexttrack' ? 't4' : 't2')
    expect(player().wantsPlay).toBe(true)
  })

  it('conserva el teclado cuando el navegador rechaza las acciones multimedia', () => {
    vi.stubGlobal('navigator', { ...navigator, mediaSession: {
      setActionHandler: () => { throw new Error('Unsupported action') },
      setPositionState: vi.fn(),
    } })
    render(<AudioEngine />)
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'MediaTrackNext', cancelable: true })))
    expect(player().current()?.id).toBe('t2')
  })

  it('sincroniza playbackState en navigator.mediaSession según el estado de reproducción', () => {
    const setActionHandler = vi.fn()
    const mediaSessionMock = {
      metadata: null,
      playbackState: 'none',
      setActionHandler,
      setPositionState: vi.fn(),
    }
    vi.stubGlobal('navigator', { ...navigator, mediaSession: mediaSessionMock })
    render(<AudioEngine />)
    expect(mediaSessionMock.playbackState).toBe('playing')
    act(() => player().pause())
    expect(mediaSessionMock.playbackState).toBe('paused')
    act(() => player().clear())
    expect(mediaSessionMock.playbackState).toBe('none')
    expect(setActionHandler).toHaveBeenCalledWith('play', expect.any(Function))
    expect(setActionHandler).toHaveBeenCalledWith('pause', expect.any(Function))
    expect(setActionHandler).toHaveBeenCalledWith('nexttrack', expect.any(Function))
    expect(setActionHandler).toHaveBeenCalledWith('previoustrack', expect.any(Function))
  })
})
