import { MotionConfig } from 'motion/react'
import { useEffect, useMemo, type ReactNode } from 'react'
import { MotionPolicyContext } from './useMotionPolicy'
import { useEffectsEnvironment } from '../../features/cinema/effects'
import { useCinemaSettings } from '../../features/cinema/useCinemaSettings'
import { DURATION, EASE, resolveMotionPolicy } from '../../lib/motion'

/** Política única de movimiento por cuenta. Combina `prefers-reduced-motion` (reactivo: se
 *  puede cambiar con la app abierta) con las preferencias existentes de Cine (movimiento
 *  reducido, intensidad y calidad). Es el único escritor de `data-effects` en <html>, que
 *  gobierna las animaciones CSS; MotionConfig gobierna las de Motion con la misma decisión.
 *  No se suscribe al reloj del reproductor ni al espectro. */
export function UiMotionProvider({ accountId, children }: { accountId: string; children: ReactNode }) {
  const { settings } = useCinemaSettings(accountId)
  const env = useEffectsEnvironment()
  const policy = useMemo(
    () => resolveMotionPolicy({ systemReduced: env.systemReduced, accountReduced: settings.reducedMotion, intensity: settings.intensity, quality: settings.quality, lowEnd: env.lowEnd }),
    [env.systemReduced, env.lowEnd, settings.reducedMotion, settings.intensity, settings.quality],
  )
  useEffect(() => {
    const root = document.documentElement
    if (policy.instant) root.dataset.effects = 'off'
    else delete root.dataset.effects
    if (policy.lite) root.dataset.motion = 'lite'
    else delete root.dataset.motion
    return () => { delete root.dataset.effects; delete root.dataset.motion }
  }, [policy.instant, policy.lite])
  return <MotionPolicyContext.Provider value={policy}>
    {/* `useReducedMotion` de Motion no reacciona a cambios en caliente; la decisión reactiva
        llega aquí ya resuelta, así que se fija explícitamente. */}
    <MotionConfig reducedMotion={policy.instant ? 'always' : 'never'} transition={policy.instant ? { duration: 0 } : { duration: DURATION.view, ease: EASE.out }}>
      {children}
    </MotionConfig>
  </MotionPolicyContext.Provider>
}
