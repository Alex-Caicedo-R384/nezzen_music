import { motion, type HTMLMotionProps } from 'motion/react'
import { forwardRef } from 'react'
import { presence, type PresenceKind } from '../../lib/motion'
import { useMotionPolicy } from './useMotionPolicy'

/** Superficies con entrada animada para usar con `asChild` de Radix. Solo entrada: Radix
 *  desmonta al cerrar, así que el cierre lógico (Escape, foco devuelto, scroll lock) es
 *  inmediato y nunca espera a una animación. */
export const EnterSurface = forwardRef<HTMLDivElement, HTMLMotionProps<'div'> & { kind?: PresenceKind; axis?: 'y' | '-y' | 'x' | 'scale' }>(
  function EnterSurface({ kind = 'menu', axis = 'scale', ...props }, ref) {
    const t = presence(useMotionPolicy(), kind, axis)
    return <motion.div ref={ref} initial={t.initial} animate={t.animate} transition={t.transition} {...props} />
  },
)

/** Velo de diálogos y cajones: fundido breve (instantáneo con movimiento reducido). */
export const EnterScrim = forwardRef<HTMLDivElement, HTMLMotionProps<'div'>>(function EnterScrim(props, ref) {
  const p = useMotionPolicy()
  const t = presence({ ...p, distance: 0 }, 'menu')
  return <motion.div ref={ref} initial={t.initial} animate={t.animate} transition={t.transition} {...props} />
})
