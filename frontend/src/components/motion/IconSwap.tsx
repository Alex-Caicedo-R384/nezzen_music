import { AnimatePresence, motion } from 'motion/react'
import type { ReactNode } from 'react'
import { iconSwap } from '../../lib/motion'
import { useMotionPolicy } from './useMotionPolicy'

/** Cambio de icono de un control según su estado real (reproducir/pausa, repetición,
 *  volumen). Se anima un wrapper interior: el botón —foco, área táctil y etiqueta— no se
 *  transforma. Los iconos entrante y saliente se apilan en la misma celda de rejilla: no
 *  ocupan sitio a la vez y no hace falta medir el layout (`popLayout` forzaba una medición
 *  síncrona en cada cambio, que se notaba en el cambio de canción con CPU lenta). */
export function IconSwap({ state, children }: { state: string; children: ReactNode }) {
  const variants = iconSwap(useMotionPolicy())
  return <span className="grid place-items-center" aria-hidden>
    <AnimatePresence initial={false}>
      <motion.span key={state} className="col-start-1 row-start-1 grid place-items-center" variants={variants} initial="out" animate="in" exit="out">{children}</motion.span>
    </AnimatePresence>
  </span>
}
