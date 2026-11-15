/** Reloj de animación compartido por todas las barras de progreso (barra inferior, expandido,
 *  Cine). Un solo `requestAnimationFrame` para todas y una sola fase:
 *  - La fase avanza con el tiempo real (delta acotado), nunca por frame ni por renders.
 *  - Solo avanza mientras haya al menos una barra suscrita (= sonando). En pausa nadie se
 *    suscribe: el bucle se detiene y la fase queda congelada; al reanudar continúa desde ahí.
 *  - Abrir Cine o el expandido monta otra barra que se une al mismo reloj: misma fase, sin
 *    reinicios ni bucles duplicados.
 *  - Pestaña oculta: el navegador detiene rAF; al volver, el delta se acota para no saltar.
 *  - Cada fotograma (60 fps): movimiento y avance del progreso fluidos. */
export interface WaveSubscriber {
  /** Redibuja con la fase dada (solo la geometría SVG; sin estado de React). */
  draw: (phase: number) => void
  /** false si la barra no se ve (p. ej. la inferior bajo Cine): se omite su trabajo. */
  visible: () => boolean
}

export const PERIOD_MS = 10000 // una vuelta de fase cada ~10 s: visible pero delicada (14 s resultaba imperceptible)
const MAX_DT = 50 // ms: tras una pausa del navegador no se recupera el tiempo perdido

const subs = new Set<WaveSubscriber>()
let phase = 0
let raf = 0
let last = 0

export const wavePhase = () => phase

function tick(now: number) {
  raf = 0
  if (!subs.size) return
  const dt = now - last
  phase += (Math.min(Math.max(dt, 0), MAX_DT) / PERIOD_MS) * 2 * Math.PI
  last = now
  for (const s of subs) if (s.visible()) s.draw(phase)
  raf = requestAnimationFrame(tick)
}

/** Une una barra al reloj mientras suena; devuelve la función para salir. */
export function subscribeWave(sub: WaveSubscriber): () => void {
  subs.add(sub)
  if (!raf) {
    last = performance.now()
    raf = requestAnimationFrame(tick)
  }
  return () => {
    subs.delete(sub)
    if (!subs.size && raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }
}

/** Solo para pruebas: estado interno observable. */
export const __waveClock = { subscribers: () => subs.size, running: () => raf !== 0, reset: () => { subs.clear(); if (raf) cancelAnimationFrame(raf); raf = 0; phase = 0 } }
