import type { Transition, Variants } from 'motion/react'
import type { EffectsIntensity, EffectsQuality } from '../features/cinema/effects'

/** Política de movimiento de la interfaz (Motion + CSS). Los tiempos reflejan los tokens
 *  `--motion-*` de styles/index.css; motion.test.ts comprueba que coinciden. */
export const DURATION = {
  feedback: 0.14,
  menu: 0.19,
  view: 0.24,
  panel: 0.34,
  standard: 0.38,
  cinema: 0.42,
} as const

export const EASE = {
  out: [0.16, 1, 0.3, 1],
  inOut: [0.65, 0, 0.35, 1],
  in: [0.4, 0, 1, 1],
  /** Fundidos grandes (entrar/salir de Cine): progresivo, perceptible y sin corte inicial. */
  cinema: [0.33, 0, 0.2, 1],
} as const satisfies Record<string, [number, number, number, number]>

/** Spring amortiguado sin rebote visible (pulsaciones, indicadores compartidos). */
export const SPRING = { type: 'spring', stiffness: 380, damping: 36, mass: 1 } as const satisfies Transition

export interface MotionPolicyInput {
  systemReduced: boolean
  accountReduced: boolean
  intensity: EffectsIntensity
  quality: EffectsQuality
  lowEnd: boolean
}

export interface MotionPolicy {
  /** Sin movimiento decorativo: los cambios son instantáneos (también la opacidad). */
  instant: boolean
  /** Calidad baja: solo fundidos breves; sin layout compartido ni desplazamientos. */
  lite: boolean
  /** Recorrido de las entradas en px (sutil 6, inmersiva 10). */
  distance: number
}

export function resolveMotionPolicy(i: MotionPolicyInput): MotionPolicy {
  // Ninguna preferencia de la cuenta puede anular la reducción pedida por el sistema.
  const instant = i.systemReduced || i.accountReduced || i.intensity === 'off'
  const lite = !instant && (i.quality === 'low' || (i.quality === 'auto' && i.lowEnd))
  return { instant, lite, distance: instant || lite ? 0 : i.intensity === 'immersive' ? 10 : 6 }
}

export const SYSTEM_DEFAULT: MotionPolicy = { instant: false, lite: false, distance: 6 }

const NONE: Transition = { duration: 0 }

export type PresenceKind = 'view' | 'menu' | 'panel' | 'sheet' | 'swap'

/** Entrada/salida para AnimatePresence o montaje. `axis` orienta el recorrido. */
export function presence(p: MotionPolicy, kind: PresenceKind, axis: 'y' | '-y' | 'x' | 'scale' = 'y') {
  if (p.instant) return { initial: false as const, animate: { opacity: 1 }, exit: { opacity: 0, transition: NONE }, transition: NONE }
  const d = kind === 'menu' ? DURATION.menu : kind === 'panel' || kind === 'sheet' ? DURATION.panel : kind === 'swap' ? DURATION.view : DURATION.view
  const dist = kind === 'sheet' ? p.distance * 4 : kind === 'menu' ? Math.min(4, p.distance) : p.distance
  const from: Record<string, number> = { opacity: 0 }
  if (dist) {
    if (axis === 'scale') from.scale = kind === 'menu' ? 0.97 : 0.985
    else if (axis === 'x') from.x = dist
    else from.y = axis === '-y' ? -dist : dist
  }
  return {
    initial: from,
    animate: { opacity: 1, x: 0, y: 0, scale: 1 },
    // La salida es más corta que la entrada: el cierre lógico nunca espera la animación.
    exit: { ...from, transition: { duration: d * 0.6, ease: EASE.in } },
    transition: { duration: d, ease: EASE.out },
  }
}

/** Transición del indicador compartido (layoutId) o `null` si no corresponde animarlo. */
export function indicator(p: MotionPolicy): Transition {
  return p.instant || p.lite ? NONE : SPRING
}

/** Cambio de icono de estado (reproducir/pausa, repetición): fundido + ligera escala. */
export function iconSwap(p: MotionPolicy): Variants {
  if (p.instant) return { in: { opacity: 1, scale: 1, transition: NONE }, out: { opacity: 0, transition: NONE } }
  const s = p.lite ? 1 : 0.6
  return {
    out: { opacity: 0, scale: s, transition: { duration: DURATION.feedback * 0.7, ease: EASE.in } },
    in: { opacity: 1, scale: 1, transition: { duration: DURATION.feedback, ease: EASE.out } },
  }
}

/** Elevación al pasar el puntero (portadas): nada con movimiento reducido o calidad baja. */
export function hoverLift(p: MotionPolicy) {
  return p.instant || p.lite ? undefined : { y: -2, scale: 1.03, transition: { duration: DURATION.feedback, ease: EASE.out } }
}

/** Entrada escalonada de metadatos (título, artista, álbum…): 2–3 regiones, 60 ms. */
export function stagger(p: MotionPolicy): Variants {
  if (p.instant) return { hidden: { opacity: 1 }, shown: { opacity: 1 } }
  return { hidden: {}, shown: { transition: { staggerChildren: p.lite ? 0 : 0.06 } } }
}
export function staggerItem(p: MotionPolicy): Variants {
  if (p.instant) return { hidden: { opacity: 1, y: 0 }, shown: { opacity: 1, y: 0 } }
  return { hidden: { opacity: 0, y: p.lite ? 0 : p.distance + 2 }, shown: { opacity: 1, y: 0, transition: { duration: DURATION.standard, ease: EASE.out } } }
}

/** Feedback de pulsación para wrappers interiores (no el área de foco ni el slider). */
export function tap(p: MotionPolicy) {
  return p.instant || p.lite ? undefined : { scale: 0.92 }
}
