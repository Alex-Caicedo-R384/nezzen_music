import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class NodeStub {
  connections = new Set<unknown>()
  connect(node: unknown) { this.connections.add(node); return node }
  disconnect(node?: unknown) { if (node) this.connections.delete(node); else this.connections.clear() }
}
class AnalyserStub extends NodeStub {
  fftSize = 0
  smoothingTimeConstant = 0
  get frequencyBinCount() { return this.fftSize / 2 }
  getByteFrequencyData(values: Uint8Array) { values.fill(96) }
  getByteTimeDomainData(values: Uint8Array) { values.fill(128); values[0] = 200 }
}
class ParamStub { value = 0; targets: number[] = []; setTargetAtTime(v: number) { this.value = v; this.targets.push(v) } }
class GainStub extends NodeStub { gain = new ParamStub() }
class CompressorStub extends NodeStub { threshold = new ParamStub(); knee = new ParamStub(); ratio = new ParamStub(); attack = new ParamStub(); release = new ParamStub() }
class ContextStub {
  static all: ContextStub[] = []
  static rejectResume = false
  static deferResume = false
  static releaseResume: (() => void) | null = null
  state: AudioContextState = 'suspended'
  destination = new NodeStub()
  source = new NodeStub()
  analyser = new AnalyserStub()
  gain = new GainStub()
  limiter = new CompressorStub()
  currentTime = 0
  sourceCount = 0
  closeCount = 0
  constructor() { ContextStub.all.push(this) }
  async resume() {
    if (ContextStub.rejectResume) throw new Error('denied')
    // Como el navegador: todas las reanudaciones pendientes se resuelven a la vez.
    if (ContextStub.deferResume) await new Promise<void>((resolve) => { const prev = ContextStub.releaseResume; ContextStub.releaseResume = () => { prev?.(); resolve() } })
    this.state = 'running'
  }
  createMediaElementSource() { this.sourceCount++; return this.source }
  createAnalyser() { return this.analyser }
  createGain() { return this.gain }
  createDynamicsCompressor() { return this.limiter }
  async close() { this.closeCount++; this.state = 'closed' }
}

/** Ruta de salida siempre conectada: fuente → ganancia → limitador → destino. */
const outputPath = (g: ContextStub) => g.source.connections.has(g.gain) && g.gain.connections.has(g.limiter) && g.limiter.connections.has(g.destination)

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  ContextStub.all = []
  ContextStub.rejectResume = false
  ContextStub.deferResume = false
  ContextStub.releaseResume = null
  vi.stubGlobal('AudioContext', ContextStub)
})
afterEach(() => { vi.runOnlyPendingTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('análisis del audio existente', () => {
  it('deja el audio sin capturar hasta una activación explícita y mantiene su estado', async () => {
    const manager = await import('./audioAnalysis')
    const audio = document.createElement('audio')
    audio.src = '/api/tracks/fixture/stream'
    audio.volume = .35
    audio.muted = true
    audio.playbackRate = 1.5
    const unregister = manager.registerAudioElement(audio)
    expect(ContextStub.all).toHaveLength(0)
    expect(await manager.enableAudioAnalysis()).toBe(true)
    expect(audio.getAttribute('src')).toBe('/api/tracks/fixture/stream')
    expect(audio.volume).toBe(.35)
    expect(audio.muted).toBe(true)
    expect(audio.playbackRate).toBe(1.5)
    unregister()
  })

  it('reutiliza una sola fuente y conserva una ruta directa al destino al desactivar', async () => {
    const manager = await import('./audioAnalysis')
    const unregister = manager.registerAudioElement(document.createElement('audio'))
    expect(await manager.enableAudioAnalysis()).toBe(true)
    const graph = ContextStub.all[0]
    expect(outputPath(graph)).toBe(true)
    expect(graph.source.connections.has(graph.analyser)).toBe(true)
    const data = new Uint8Array(4)
    manager.getAudioAnalyser()!.getByteFrequencyData(data)
    expect([...data]).toEqual([96, 96, 96, 96])
    manager.disableAudioAnalysis()
    expect(manager.getAudioAnalyser()).toBeNull()
    expect(outputPath(graph)).toBe(true)
    expect(graph.source.connections.has(graph.analyser)).toBe(false)
    expect(graph.state).toBe('running')
    expect(await manager.enableAudioAnalysis()).toBe(true)
    expect(ContextStub.all).toHaveLength(1)
    expect(graph.sourceCount).toBe(1)
    unregister()
  })

  it('no captura el elemento si el navegador rechaza activar el contexto', async () => {
    const manager = await import('./audioAnalysis')
    const unregister = manager.registerAudioElement(document.createElement('audio'))
    ContextStub.rejectResume = true
    expect(await manager.enableAudioAnalysis()).toBe(false)
    expect(ContextStub.all[0].sourceCount).toBe(0)
    expect(ContextStub.all[0].closeCount).toBe(1)
    unregister()
  })

  it('tolera StrictMode y libera el grafo sólo tras el desmontaje real', async () => {
    const manager = await import('./audioAnalysis')
    const audio = document.createElement('audio')
    const first = manager.registerAudioElement(audio)
    expect(await manager.enableAudioAnalysis()).toBe(true)
    const graph = ContextStub.all[0]
    first()
    const second = manager.registerAudioElement(audio)
    await vi.runOnlyPendingTimersAsync()
    expect(graph.closeCount).toBe(0)
    expect(await manager.enableAudioAnalysis()).toBe(true)
    expect(graph.sourceCount).toBe(1)
    second()
    await vi.runOnlyPendingTimersAsync()
    expect(graph.closeCount).toBe(1)
    expect(graph.source.connections.size).toBe(0)
    manager.registerAudioElement(audio)()
    expect(await manager.enableAudioAnalysis()).toBe(false)
    expect(graph.sourceCount).toBe(1)
  })

  it('serializa activaciones simultáneas sin capturar dos veces', async () => {
    const manager = await import('./audioAnalysis')
    const unregister = manager.registerAudioElement(document.createElement('audio'))
    ContextStub.deferResume = true
    const first = manager.enableAudioAnalysis()
    const second = manager.enableAudioAnalysis()
    ContextStub.releaseResume!()
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(ContextStub.all).toHaveLength(1)
    expect(ContextStub.all[0].sourceCount).toBe(1)
    unregister()
  })

  it('descarta una activación pendiente si desaparece el elemento', async () => {
    const manager = await import('./audioAnalysis')
    const unregister = manager.registerAudioElement(document.createElement('audio'))
    ContextStub.deferResume = true
    const activation = manager.enableAudioAnalysis()
    unregister()
    await vi.runOnlyPendingTimersAsync()
    ContextStub.releaseResume!()
    expect(await activation).toBe(false)
    expect(ContextStub.all[0].sourceCount).toBe(0)
    expect(ContextStub.all[0].closeCount).toBe(1)
  })

  it('intenta reanudar un grafo ya capturado cuando vuelve la reproducción', async () => {
    const manager = await import('./audioAnalysis')
    const audio = document.createElement('audio')
    const unregister = manager.registerAudioElement(audio)
    await manager.enableAudioAnalysis()
    const graph = ContextStub.all[0]
    graph.state = 'suspended'
    audio.dispatchEvent(new Event('play'))
    await Promise.resolve()
    expect(graph.state).toBe('running')
    expect(graph.sourceCount).toBe(1)
    unregister()
  })

  it('ofrece fallback sin Web Audio', async () => {
    vi.stubGlobal('AudioContext', undefined)
    const manager = await import('./audioAnalysis')
    manager.registerAudioElement(document.createElement('audio'))()
    expect(await manager.enableAudioAnalysis()).toBe(false)
    expect(ContextStub.all).toHaveLength(0)
  })
  it('reanuda la ruta audible al volver a una pestaña que estaba reproduciendo', async () => {
    const manager = await import('./audioAnalysis')
    const audio = document.createElement('audio')
    Object.defineProperty(audio, 'paused', { get: () => false })
    const unregister = manager.registerAudioElement(audio)
    await manager.enableAudioAnalysis()
    const graph = ContextStub.all[0]
    graph.state = 'suspended'
    document.dispatchEvent(new Event('visibilitychange'))
    await Promise.resolve()
    expect(graph.state).toBe('running')
    unregister()
  })
})

describe('volumen por encima de 100 %', () => {
  it('sin amplificar ni visualizador no captura el <audio>; al amplificar aplica la ganancia con limitador', async () => {
    const manager = await import('./audioAnalysis')
    const audio = document.createElement('audio')
    const unregister = manager.registerAudioElement(audio)
    expect(await manager.setOutputBoost(1)).toBe(true)
    expect(ContextStub.all).toHaveLength(0) // 100 %: reproducción nativa intacta
    expect(await manager.setOutputBoost(1.6)).toBe(true)
    const graph = ContextStub.all[0]
    expect(graph.sourceCount).toBe(1)
    expect(outputPath(graph)).toBe(true)
    expect(graph.gain.gain.value).toBeCloseTo(1.6)
    expect(graph.limiter.threshold.value).toBe(-1)
    expect(graph.source.connections.has(graph.analyser)).toBe(false) // sin visualizador
    await manager.setOutputBoost(5) // tope 200 %
    expect(graph.gain.gain.value).toBe(2)
    await manager.setOutputBoost(0.4) // bajar de 100 %: ganancia 1, el resto lo hace el elemento
    expect(graph.gain.gain.value).toBe(1)
    expect(ContextStub.all).toHaveLength(1)
    unregister()
  })

  it('el visualizador y la amplificación comparten un único grafo y una única fuente', async () => {
    const manager = await import('./audioAnalysis')
    const unregister = manager.registerAudioElement(document.createElement('audio'))
    await manager.setOutputBoost(1.5)
    expect(await manager.enableAudioAnalysis()).toBe(true)
    const graph = ContextStub.all[0]
    expect(ContextStub.all).toHaveLength(1)
    expect(graph.sourceCount).toBe(1)
    expect(graph.source.connections.has(graph.analyser)).toBe(true)
    expect(outputPath(graph)).toBe(true)
    unregister()
  })

  it('si el navegador no deja arrancar el audio, no captura el elemento (sigue nativo)', async () => {
    ContextStub.rejectResume = true
    const manager = await import('./audioAnalysis')
    const unregister = manager.registerAudioElement(document.createElement('audio'))
    expect(await manager.setOutputBoost(1.8)).toBe(false)
    expect(ContextStub.all.every((c) => c.sourceCount === 0)).toBe(true)
    unregister()
  })
})
