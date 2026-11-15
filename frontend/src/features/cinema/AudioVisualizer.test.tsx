import { act, cleanup, render } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioVisualizer } from './AudioVisualizer'
import { drawAudioFrame } from './canvasFrame'

const analysis = vi.hoisted(() => ({ getAudioAnalyser: vi.fn(), disableAudioAnalysis: vi.fn() }))
vi.mock('./audioAnalysis', () => analysis)

function canvasContext() {
  return {
    clearRect: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
    fillStyle: '', strokeStyle: '', lineWidth: 0,
  }
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('datos reales del visualizador', () => {
  it('dibuja barras que corresponden a las muestras y deja el silencio vacío', () => {
    const ctx = canvasContext()
    drawAudioFrame(ctx as unknown as CanvasRenderingContext2D, new Uint8Array([0, 0, 255, 255]), 'bars', 100, 40)
    expect(ctx.fillRect.mock.calls.some(([, , , height]) => height > 0)).toBe(true)
    ctx.fillRect.mockClear()
    drawAudioFrame(ctx as unknown as CanvasRenderingContext2D, new Uint8Array(4), 'bars', 100, 40)
    expect(ctx.fillRect.mock.calls.every(([, , , height]) => height === 0)).toBe(true)
  })
  it('reparte el espectro grave en bandas logarítmicas y la sensibilidad solo escala datos reales', () => {
    const ctx = canvasContext()
    const samples = new Uint8Array(1024)
    samples.fill(200, 0, 40)
    drawAudioFrame(ctx as unknown as CanvasRenderingContext2D, samples, 'bars', 480, 100)
    const lit = ctx.fillRect.mock.calls.filter(([, , , height]) => height > 0).length
    expect(lit).toBeGreaterThan(48 * 0.4)
    ctx.fillRect.mockClear()
    drawAudioFrame(ctx as unknown as CanvasRenderingContext2D, new Uint8Array(1024), 'bars', 480, 100, 2)
    expect(ctx.fillRect.mock.calls.every(([, , , height]) => height === 0)).toBe(true)
  })
  it('traza la onda usando amplitudes reales alrededor del centro', () => {
    const ctx = canvasContext()
    drawAudioFrame(ctx as unknown as CanvasRenderingContext2D, new Uint8Array([128, 0, 255]), 'wave', 100, 40)
    expect(ctx.moveTo).toHaveBeenCalledWith(0, 20)
    expect(ctx.lineTo).toHaveBeenCalledWith(50, 40)
    expect(ctx.lineTo).toHaveBeenCalledWith(100, .15625)
  })
})

describe('ciclo de vida del canvas', () => {
  const frames = new Map<number, FrameRequestCallback>()
  let context: ReturnType<typeof canvasContext>
  beforeEach(() => {
    frames.clear()
    let frameId = 0
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
    context = canvasContext()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
    analysis.getAudioAnalyser.mockReturnValue({
      fftSize: 4, frequencyBinCount: 2,
      getByteFrequencyData: (data: Uint8Array) => data.fill(160),
      getByteTimeDomainData: (data: Uint8Array) => data.fill(192),
    })
    analysis.disableAudioAnalysis.mockClear()
  })
  const frame = (timestamp: number) => {
    const [id, callback] = frames.entries().next().value!
    frames.delete(id)
    act(() => callback(timestamp))
  }
  it('lee el analizador al activar y detiene los dibujos al desactivar', async () => {
    const { container, rerender } = render(<AudioVisualizer enabled variant="bars" />)
    frame(16)
    expect(context.fillRect).toHaveBeenCalled()
    expect(container.querySelectorAll('audio')).toHaveLength(0)
    expect(container.querySelector('canvas')).toHaveAttribute('aria-hidden', 'true')
    rerender(<AudioVisualizer enabled={false} variant="bars" />)
    expect(frames.size).toBe(0)
    // La liberación se difiere un tick (tolerancia a StrictMode) y es única.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(analysis.disableAudioAnalysis).toHaveBeenCalledOnce()
  })
  it('limita a instantáneas discretas cuando se pide movimiento reducido', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    render(<AudioVisualizer enabled variant="wave" />)
    frame(16)
    const count = context.stroke.mock.calls.length
    frame(32)
    expect(context.stroke).toHaveBeenCalledTimes(count)
    frame(600)
    expect(context.stroke).toHaveBeenCalledTimes(count + 1)
  })
  it('avisa de indisponibilidad sin intentar reproducir otro audio', () => {
    analysis.getAudioAnalyser.mockReturnValue(null)
    const unavailable = vi.fn()
    const { container } = render(<AudioVisualizer enabled variant="bars" onUnavailable={unavailable} />)
    frame(16)
    expect(unavailable).toHaveBeenCalledOnce()
    expect(frames.size).toBe(0)
    expect(container.querySelector('audio')).toBeNull()
  })
  it('conserva el análisis al remontar efectos en StrictMode y lo libera al salir', () => {
    vi.useFakeTimers()
    const view = render(<StrictMode><AudioVisualizer enabled variant="bars" /></StrictMode>)
    act(() => vi.runOnlyPendingTimers())
    expect(analysis.disableAudioAnalysis).not.toHaveBeenCalled()
    view.unmount()
    act(() => vi.runOnlyPendingTimers())
    expect(analysis.disableAudioAnalysis).toHaveBeenCalledOnce()
    vi.useRealTimers()
  })
})
