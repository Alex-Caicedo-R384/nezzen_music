import { disableAudioAnalysis, getAudioAnalyser } from './audioAnalysis'

/** Un único bucle requestAnimationFrame para todo lo que lee el analizador (visualizador
 *  y reacción ambiental). Cada suscriptor fija su propia frecuencia; el bucle se detiene
 *  sin suscriptores y mientras la pestaña está oculta. */
type FrameCallback = (analyser: AnalyserNode | null, timestamp: number) => void
interface Subscriber { fn: FrameCallback; interval: number; last: number }

const subscribers = new Set<Subscriber>()
let frameId = 0
let listening = false

function tick(timestamp: number) {
  frameId = 0
  if (!subscribers.size || document.hidden) return
  const analyser = getAudioAnalyser()
  for (const sub of [...subscribers]) {
    if (!subscribers.has(sub) || timestamp - sub.last < sub.interval) continue
    sub.last = timestamp
    sub.fn(analyser, timestamp)
  }
  schedule()
}

function schedule() {
  if (frameId || !subscribers.size || document.hidden) return
  frameId = requestAnimationFrame(tick)
}

function onVisibility() { schedule() }

export function subscribeAudioFrames(fn: FrameCallback, fps: number): () => void {
  if (!listening) {
    document.addEventListener('visibilitychange', onVisibility)
    listening = true
  }
  const sub: Subscriber = { fn, interval: 1000 / Math.max(1, fps), last: -Infinity }
  subscribers.add(sub)
  schedule()
  return () => {
    subscribers.delete(sub)
    if (!subscribers.size) {
      if (frameId) cancelAnimationFrame(frameId)
      frameId = 0
      document.removeEventListener('visibilitychange', onVisibility)
      listening = false
    }
  }
}

/** Cada consumidor del analizador declara su uso; la derivación se desconecta cuando
 *  el último lo suelta. El diferido tolera el doble montaje de StrictMode. */
let claims = 0
let pendingRelease: ReturnType<typeof setTimeout> | null = null
export function claimAnalysis(): () => void {
  claims++
  if (pendingRelease !== null) clearTimeout(pendingRelease)
  pendingRelease = null
  let released = false
  return () => {
    if (released) return
    released = true
    claims--
    if (claims) return
    pendingRelease = setTimeout(() => {
      pendingRelease = null
      if (!claims) disableAudioAnalysis()
    }, 0)
  }
}

/** Energía de graves (≈ 80–520 Hz) normalizada 0..1 de una lectura de frecuencias. */
export function bassEnergy(bins: Uint8Array, binCount: number): number {
  const last = Math.min(bins.length - 1, Math.max(1, Math.round(binCount * 0.024)))
  let total = 0
  for (let i = 1; i <= last; i++) total += bins[i]
  return last ? total / last / 255 : 0
}

/** Energía de agudos (voz, platillos ≈ 2–8 kHz) 0..1. */
export function trebleEnergy(bins: Uint8Array): number {
  const a = Math.round(bins.length * 0.09), b = Math.round(bins.length * 0.36)
  let total = 0
  for (let i = a; i < b; i++) total += bins[i]
  return b > a ? total / (b - a) / 255 : 0
}

/** Últimos valores de la reacción, para consumidores que dibujan (partículas) sin leer
 *  estilos ni pasar por React. `beat` aumenta en cada golpe detectado. */
export const liveEnergy = { bass: 0, treble: 0, beat: 0, flux: 0 }

interface ReactionOptions {
  fps: number
  /** Automática: avisa si el bucle compartido no mantiene el ritmo pedido. */
  onSlow?: () => void
}

/** Escribe ``--energy`` (0..1, suavizado) en ``target`` sin pasar por React. La lentitud
 *  se mide con los intervalos entre llamadas del mismo bucle: no hay un segundo rAF. */
export function subscribeEnergy(target: HTMLElement, { fps, onSlow }: ReactionOptions): () => void {
  const interval = 1000 / Math.max(1, fps)
  let level = 0
  let average = -1
  let tLevel = 0
  let tAverage = -1
  let lastBeat = -Infinity
  let prevRaw = -1
  let fluxAvg = 0
  let warm = 0
  let samples = new Uint8Array(0)
  let previous = -1
  let prevTreble = -1
  let lastCall = -1
  let calls = 0
  let late = 0
  const write = (value: number) => {
    if (Math.abs(value - previous) < 0.004) return
    previous = value
    target.style.setProperty('--energy', value.toFixed(3))
  }
  const stop = subscribeAudioFrames((analyser, timestamp) => {
    if (onSlow && lastCall >= 0) {
      // Un intervalo que supera el pedido en más de 50 ms indica fotogramas perdidos.
      if (timestamp - lastCall > interval + 50) late++
      if (++calls >= 60) {
        if (late / calls > 0.25) onSlow()
        calls = late = 0
      }
    }
    lastCall = timestamp
    if (!analyser) {
      level *= 0.85
      tLevel *= 0.85
      liveEnergy.bass = level; liveEnergy.treble = tLevel
      return write(level)
    }
    if (samples.length !== analyser.frequencyBinCount) samples = new Uint8Array(analyser.frequencyBinCount)
    analyser.getByteFrequencyData(samples)
    const raw = bassEnergy(samples, samples.length)
    // Pulso = subida sobre la media reciente de la banda. Un bajo sostenido (o un tono
    // constante) no deja la luz fija al máximo: solo los golpes la hacen latir.
    average = average < 0 ? raw : average + (raw - average) * 0.04
    // Calentamiento (~1 s): el analizador recién conectado parte de silencio y la primera
    // lectura parecería un golpe enorme; sin esta rampa la luz destellaba al abrir Cine.
    warm = Math.min(1, warm + 1 / Math.max(1, fps))
    // Más sensible (×4): la música real viene comprimida y sus golpes sobresalen poco de la media.
    const pulse = warm * Math.min(1, Math.max(0, (raw - average) / Math.max(0.12, 1 - average)) * 4)
    // Ataque rápido y caída lenta: sigue el pulso sin parpadear.
    const before = level
    level += (pulse - level) * (pulse > level ? 0.5 : 0.1)
    write(level)
    // Agudos: brillo fino («ráfagas»), con su propia media para no seguir un tono constante.
    const traw = trebleEnergy(samples)
    tAverage = tAverage < 0 ? traw : tAverage + (traw - tAverage) * 0.05
    const tpulse = warm * Math.min(1, Math.max(0, (traw - tAverage) / Math.max(0.1, 1 - tAverage)) * 3)
    tLevel += (tpulse - tLevel) * (tpulse > tLevel ? 0.45 : 0.12)
    if (Math.abs(tLevel - prevTreble) >= 0.004) { prevTreble = tLevel; target.style.setProperty('--treble', tLevel.toFixed(3)) }
    // Golpe: subida brusca de graves. Alterna data-beat (a/b) para relanzar la onda CSS.
    // Detección por subida brusca (flujo) de los graves crudos, no por el nivel suavizado
    // (que con música densa se satura y no «rebota»).
    const flux = prevRaw < 0 ? 0 : raw - prevRaw
    prevRaw = raw
    liveEnergy.flux = Math.max(liveEnergy.flux * 0.98, flux)
    void before
    fluxAvg = fluxAvg + (Math.max(0, flux) - fluxAvg) * 0.08
    if (warm > 0.95 && flux > Math.max(0.018, fluxAvg * 2.2) && timestamp - lastBeat > 240) {
      lastBeat = timestamp
      liveEnergy.beat++
      target.dataset.beat = liveEnergy.beat % 2 ? 'a' : 'b'
    }
    liveEnergy.bass = level; liveEnergy.treble = tLevel
  }, fps)
  return () => {
    stop()
    target.style.removeProperty('--energy')
    target.style.removeProperty('--treble')
    delete target.dataset.beat
    liveEnergy.bass = liveEnergy.treble = 0
  }
}
