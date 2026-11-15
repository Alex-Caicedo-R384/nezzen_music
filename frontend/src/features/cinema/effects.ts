import { useEffect, useState } from 'react'

/** Calidad = coste de renderizado que se permite. Intensidad = cuánto se perciben los
 *  efectos. Son independientes: «Alta + Sutil» renderiza todo pero con poca amplitud. */
export type EffectsQuality = 'auto' | 'high' | 'low'
export type EffectsIntensity = 'off' | 'subtle' | 'immersive'

export interface EffectsInput {
  quality: EffectsQuality
  intensity: EffectsIntensity
  reducedMotion: boolean // sistema o preferencia de la cuenta
  lowEnd: boolean
  finePointer: boolean
  degraded?: boolean // Automática detectó fotogramas lentos
}

export interface Effects {
  /** Multiplicador de amplitud (0 = nada visible). */
  level: number
  /** Reacción ambiental al audio y su frecuencia de muestreo. */
  react: boolean
  reactFps: number
  /** Deriva lenta del fondo. */
  drift: boolean
  /** Inclinación de la portada (máx. 3°), solo con puntero preciso. */
  tilt: boolean
  /** Capa de portada desenfocada; en calidad baja solo quedan los gradientes. */
  backdrop: boolean
  /** Fundidos y escalas al cambiar de canción o de línea. */
  transitions: boolean
}

export const TILT_MAX_DEG = 3

export function resolveEffects(input: EffectsInput): Effects {
  const level = input.intensity === 'off' ? 0 : input.intensity === 'subtle' ? 1 : 1.8
  const tier = input.quality === 'high' ? 'high' : input.quality === 'low' ? 'low' : input.lowEnd || input.degraded ? 'low' : 'auto'
  const motion = level > 0 && !input.reducedMotion
  return {
    level,
    // Reacción al sonido: solo la apaga la calidad «Baja» elegida (no la detección de equipo
    // modesto, que antes la desactivaba sin avisar). En equipos modestos va a 15 Hz.
    react: motion && input.quality !== 'low' && !input.degraded,
    // Alta: 30 Hz; Automática: 15 Hz (adaptativa, puede degradarse a baja).
    reactFps: tier === 'high' ? 30 : tier === 'low' ? 15 : 24, // 24 Hz: capta los golpes de bombo sin coste notable
    drift: motion && tier !== 'low',
    tilt: motion && tier !== 'low' && input.finePointer,
    backdrop: tier !== 'low',
    transitions: motion,
  }
}

/** Equipo modesto: pocos núcleos, poca memoria o ahorro de datos. */
export function detectLowEnd(nav: Navigator = navigator): boolean {
  const n = nav as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }
  return (n.hardwareConcurrency > 0 && n.hardwareConcurrency <= 4) || (!!n.deviceMemory && n.deviceMemory <= 4) || !!n.connection?.saveData
}

function useMedia(query: string): boolean {
  const get = () => globalThis.matchMedia?.(query).matches ?? false
  const [matches, setMatches] = useState(get)
  useEffect(() => {
    const list = globalThis.matchMedia?.(query)
    if (!list?.addEventListener) return
    const change = () => setMatches(list.matches)
    list.addEventListener('change', change)
    return () => list.removeEventListener('change', change)
  }, [query])
  return matches
}

export function useEffectsEnvironment() {
  const systemReduced = useMedia('(prefers-reduced-motion: reduce)')
  const finePointer = useMedia('(hover: hover) and (pointer: fine)')
  const [lowEnd] = useState(() => (typeof navigator === 'undefined' ? false : detectLowEnd()))
  return { systemReduced, finePointer, lowEnd }
}
