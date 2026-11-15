import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { presence } from '../../lib/motion'
import { useMotionPolicy } from './useMotionPolicy'

/** Entrada breve de una vista (opacidad + 6 px). Solo entrada: al cambiar de vista no se
 *  mantienen dos árboles interactivos a la vez y el foco no queda en un nodo que sale.
 *  `id` es la vista (no cada tecla, página ni ámbito): el contenido interno no se remonta
 *  por actualizaciones de datos. Al terminar, Motion deja `transform: none`. */
export function ViewTransition({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  const t = presence(useMotionPolicy(), 'view')
  return <motion.div key={id} data-view={id} className={className} initial={t.initial} animate={t.animate} transition={t.transition}>{children}</motion.div>
}
