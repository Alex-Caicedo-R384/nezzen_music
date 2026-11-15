/** An optional tap on the player's existing audio element. No stream or second player.
 *  Grafo: source → gain (volumen > 100 %) → limiter → destination; el analizador de Cine
 *  cuelga de la fuente. Solo se crea si se usa el visualizador o se amplifica: con volumen
 *  ≤ 100 % y sin visualizador, la reproducción sigue siendo 100 % nativa. */
interface AudioGraph {
  context: AudioContext
  source: MediaElementAudioSourceNode
  analyser: AnalyserNode
  gain: GainNode
  limiter: DynamicsCompressorNode
  analysing: boolean
}

/** Ganancia extra sobre el volumen nativo (1 = sin amplificar, máx. 2 = 200 %). */
let outputBoost = 1
interface Registration {
  users: number
  disposal: ReturnType<typeof setTimeout> | null
  activation: Promise<boolean> | null
  requested: boolean
  resume: () => void
  visibility: () => void
}

// Keep the association even after disposal: an element must never acquire a second source.
const graphs = new WeakMap<HTMLAudioElement, AudioGraph>()
const registrations = new WeakMap<HTMLAudioElement, Registration>()
let activeElement: HTMLAudioElement | null = null

function closeContext(context: AudioContext) {
  if (context.state !== 'closed') void context.close().catch(() => {})
}

function stopTap(graph: AudioGraph) {
  if (!graph.analysing) return
  graph.source.disconnect(graph.analyser)
  graph.analysing = false
}

/** Registering does not create a context or alter native media playback. */
export function registerAudioElement(element: HTMLAudioElement): () => void {
  let registration = registrations.get(element)
  if (!registration) {
    const resume = () => {
      const graph = graphs.get(element)
      if (graph && graph.context.state !== 'running' && graph.context.state !== 'closed') void graph.context.resume().catch(() => {})
      // Volumen > 100 % restaurado al recargar: el contexto solo puede arrancar con un gesto
      // (reproducir); entonces se aplica la amplificación pendiente.
      if (!graph && outputBoost > 1) void setOutputBoost(outputBoost)
    }
    const visibility = () => { if (!document.hidden && !element.paused) resume() }
    registration = { users: 0, disposal: null, activation: null, requested: false, resume, visibility }
    registrations.set(element, registration)
    element.addEventListener('play', resume)
    document.addEventListener('visibilitychange', visibility)
  }
  const record = registration
  record.users++
  if (record.disposal !== null) clearTimeout(record.disposal)
  record.disposal = null
  activeElement = element
  let released = false
  return () => {
    if (released) return
    released = true
    record.users--
    if (record.users) return
    // React StrictMode re-registers the same DOM element before this task runs.
    record.disposal = setTimeout(() => {
      if (record.users) return
      record.requested = false
      record.disposal = null
      element.removeEventListener('play', record.resume)
      document.removeEventListener('visibilitychange', record.visibility)
      registrations.delete(element)
      if (activeElement === element) activeElement = null
      const graph = graphs.get(element)
      if (graph) {
        graph.source.disconnect()
        graph.analyser.disconnect()
        graph.gain.disconnect()
        graph.limiter.disconnect()
        graph.analysing = false
        closeContext(graph.context)
      }
    }, 0)
  }
}

/** Call directly from a user gesture; resume starts before the first await. */
/** Contexto cuya reanudación espera un gesto del usuario. */
let waitingContext: AudioContext | null = null

export function enableAudioAnalysis(): Promise<boolean> {
  const element = activeElement
  const registration = element ? registrations.get(element) : null
  if (!element || !registration?.users) return Promise.resolve(false)
  registration.requested = true
  if (registration.activation) {
    // Activación colgada esperando un gesto: reanudar aquí (dentro del gesto) resuelve la
    // espera pendiente del mismo contexto.
    if (waitingContext?.state === 'suspended') void waitingContext.resume().catch(() => undefined)
    return registration.activation
  }
  const activation = activate(element, registration)
  registration.activation = activation
  void activation.finally(() => {
    if (registration.activation === activation) registration.activation = null
  })
  return activation
}

async function activate(element: HTMLAudioElement, registration: Registration): Promise<boolean> {
  const graph = await ensureGraph(element, registration, () => registration.requested)
  if (!graph) return false
  if (!graph.analysing) {
    graph.source.connect(graph.analyser)
    graph.analysing = true
  }
  return true
}

/** Crea (una sola vez por elemento) el grafo de salida. `wanted` se comprueba tras el await:
 *  si ya no hace falta, no se captura el elemento. */
async function ensureGraph(element: HTMLAudioElement, registration: Registration, wanted: () => boolean): Promise<AudioGraph | null> {
  let graph = graphs.get(element)
  if (graph?.context.state === 'closed') return null
  const Constructor = globalThis.AudioContext
    ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!graph && !Constructor) return null
  let context: AudioContext | undefined
  try {
    context = graph?.context ?? new Constructor()
    if (context.state !== 'running') {
      waitingContext = context
      try { await context.resume() } finally { if (waitingContext === context) waitingContext = null }
    }
    const stillWanted = registration.users > 0 && wanted() && activeElement === element
    if (context.state !== 'running' || !stillWanted) {
      if (!graph) closeContext(context)
      return null
    }
    if (!graph) {
      // Do fallible setup before capturing the element. Once captured, the output path
      // (gain → limiter → destination) stays connected for the element's entire lifetime.
      const analyser = context.createAnalyser()
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = .78
      const gain = context.createGain()
      gain.gain.value = outputBoost
      // Limitador suave: transparente por debajo de -1 dBFS; evita saturar al amplificar.
      const limiter = context.createDynamicsCompressor()
      limiter.threshold.value = -1
      limiter.knee.value = 0
      limiter.ratio.value = 20
      limiter.attack.value = 0.003
      limiter.release.value = 0.25
      const source = context.createMediaElementSource(element)
      graph = { context, source, analyser, gain, limiter, analysing: false }
      graphs.set(element, graph)
      source.connect(gain)
      gain.connect(limiter)
      limiter.connect(context.destination)
    }
    return graph
  } catch {
    if (!graphs.has(element) && context) closeContext(context)
    return null
  }
}

/** Volumen por encima de 100 %: el elemento queda al máximo nativo y el excedente lo aplica
 *  la ganancia de Web Audio (con transición corta, sin chasquidos). Llamar desde el gesto
 *  del usuario (deslizador) para que el contexto pueda arrancar. Sin amplificar y sin grafo
 *  no hace nada: no se captura el elemento innecesariamente. */
export function setOutputBoost(boost: number): Promise<boolean> {
  outputBoost = Math.min(2, Math.max(1, boost))
  const element = activeElement
  const registration = element ? registrations.get(element) : null
  if (!element || !registration?.users) return Promise.resolve(false)
  const existing = graphs.get(element)
  if (existing) {
    existing.gain.gain.setTargetAtTime(outputBoost, existing.context.currentTime, 0.03)
    return Promise.resolve(true)
  }
  if (outputBoost <= 1) return Promise.resolve(true)
  return ensureGraph(element, registration, () => outputBoost > 1).then((graph) => {
    graph?.gain.gain.setTargetAtTime(outputBoost, graph.context.currentTime, 0.03)
    return !!graph
  })
}

/** Remove only the analysis branch. Never suspend or close a live media context. */
export function disableAudioAnalysis(): void {
  if (!activeElement) return
  const registration = registrations.get(activeElement)
  if (registration) registration.requested = false
  const graph = graphs.get(activeElement)
  if (graph) stopTap(graph)
}

export function getAudioAnalyser(): AnalyserNode | null {
  if (!activeElement) return null
  const graph = graphs.get(activeElement)
  return graph?.analysing && graph.context.state === 'running' ? graph.analyser : null
}
