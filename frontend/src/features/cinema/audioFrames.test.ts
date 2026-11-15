import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const analysis = vi.hoisted(() => ({ getAudioAnalyser: vi.fn(), disableAudioAnalysis: vi.fn() }))
vi.mock('./audioAnalysis', () => analysis)

import { bassEnergy, claimAnalysis, subscribeAudioFrames, subscribeEnergy } from './audioFrames'

const frames = new Map<number, FrameRequestCallback>()
let frameId = 0
const runFrame = (t: number) => {
  const pending = [...frames.entries()]
  frames.clear()
  for (const [, cb] of pending) cb(t)
}

beforeEach(() => {
  frames.clear()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++frameId, cb); return frameId })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  analysis.getAudioAnalyser.mockReturnValue({ frequencyBinCount: 256, getByteFrequencyData: (d: Uint8Array) => d.fill(200) })
  analysis.disableAudioAnalysis.mockClear()
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('bucle compartido', () => {
  it('un solo requestAnimationFrame para varios consumidores, cada uno a su ritmo', () => {
    const a = vi.fn()
    const b = vi.fn()
    const stopA = subscribeAudioFrames(a, 30)
    const stopB = subscribeAudioFrames(b, 15)
    try {
      expect(frames.size).toBe(1)
      runFrame(0); runFrame(40); runFrame(80)
      expect(frames.size).toBe(1)
      expect(a).toHaveBeenCalledTimes(3) // intervalo ~33 ms
      expect(b).toHaveBeenCalledTimes(2) // 0 y 80 ms (intervalo ~67 ms)
    } finally { stopA(); stopB() }
    expect(frames.size).toBe(0)
  })
  it('se detiene con la pestaña oculta y se reanuda al volver', () => {
    const fn = vi.fn()
    const stop = subscribeAudioFrames(fn, 30)
    try {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
      runFrame(0)
      expect(fn).not.toHaveBeenCalled()
      expect(frames.size).toBe(0)
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
      document.dispatchEvent(new Event('visibilitychange'))
      expect(frames.size).toBe(1)
      runFrame(100)
      expect(fn).toHaveBeenCalledOnce()
    } finally {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
      stop()
    }
  })
})

describe('consumidores del analizador', () => {
  it('desconecta la derivación solo cuando el último consumidor la suelta, una vez', async () => {
    const releaseA = claimAnalysis()
    const releaseB = claimAnalysis()
    releaseA()
    releaseA() // idempotente
    await new Promise((r) => setTimeout(r, 0))
    expect(analysis.disableAudioAnalysis).not.toHaveBeenCalled()
    releaseB()
    await new Promise((r) => setTimeout(r, 0))
    expect(analysis.disableAudioAnalysis).toHaveBeenCalledOnce()
  })
})

describe('reacción ambiental', () => {
  it('calcula la energía de graves sin inventar amplitud', () => {
    expect(bassEnergy(new Uint8Array(256), 256)).toBe(0)
    expect(bassEnergy(new Uint8Array(256).fill(255), 256)).toBe(1)
  })
  it('un tono sostenido no satura la luz; los golpes sí la hacen latir; decae y se limpia', () => {
    let fill = 200
    analysis.getAudioAnalyser.mockReturnValue({ frequencyBinCount: 256, getByteFrequencyData: (d: Uint8Array) => d.fill(fill) })
    const el = document.createElement('div')
    const stop = subscribeEnergy(el, { fps: 30 })
    const value = () => Number(el.style.getPropertyValue('--energy') || 0)
    try {
      for (let t = 0; t < 2000; t += 40) runFrame(t)
      expect(value()).toBeLessThan(0.05) // bajo constante: sin pulso
      fill = 255 // golpe
      runFrame(2040); runFrame(2080)
      const peak = value()
      expect(peak).toBeGreaterThan(0.3)
      analysis.getAudioAnalyser.mockReturnValue(null)
      runFrame(2120)
      expect(value()).toBeLessThan(peak)
    } finally { stop() }
    expect(el.style.getPropertyValue('--energy')).toBe('')
    expect(frames.size).toBe(0)
  })
  it('Automática avisa cuando el ritmo real no se sostiene', () => {
    const slow = vi.fn()
    const stop = subscribeEnergy(document.createElement('div'), { fps: 15, onSlow: slow })
    for (let i = 0, t = 0; i < 70; i++, t += 180) runFrame(t) // 180 ms ≫ 67 ms + 50 ms
    expect(slow).toHaveBeenCalled()
    stop()
  })
  it('no avisa con un ritmo sano', () => {
    const slow = vi.fn()
    const stop = subscribeEnergy(document.createElement('div'), { fps: 15, onSlow: slow })
    for (let i = 0, t = 0; i < 300; i++, t += 17) runFrame(t)
    expect(slow).not.toHaveBeenCalled()
    stop()
  })
})
