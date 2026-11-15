import { createContext, useContext } from 'react'
import { useEffectsEnvironment } from '../../features/cinema/effects'
import { SYSTEM_DEFAULT, type MotionPolicy } from '../../lib/motion'

export const MotionPolicyContext = createContext<MotionPolicy | null>(null)

const SYSTEM_REDUCED: MotionPolicy = { instant: true, lite: false, distance: 0 }

/** Política vigente. Dentro del shell la fija UiMotionProvider (sistema + cuenta); fuera
 *  (bienvenida, acceso) solo cuenta `prefers-reduced-motion`, también reactivo. */
export function useMotionPolicy(): MotionPolicy {
  const fromShell = useContext(MotionPolicyContext)
  const { systemReduced } = useEffectsEnvironment()
  return fromShell ?? (systemReduced ? SYSTEM_REDUCED : SYSTEM_DEFAULT)
}
