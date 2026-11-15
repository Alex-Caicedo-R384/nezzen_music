import { motion, type HTMLMotionProps } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import { DURATION, EASE } from '../../lib/motion'
import { cn } from '../../lib/utils'
import { useMotionPolicy } from './useMotionPolicy'

type Layer = { id: string; version: string; node: ReactNode }

/** Fundido cruzado de portada por identidad de reproducción (`entry.uid`, no `track.id`:
 *  una canción repetida en la cola es otra entrada). Como máximo dos capas: un cambio rápido
 *  descarta al instante la saliente anterior, así nunca se acumulan ni queda en primer plano
 *  la portada de otra canción. `version` (p. ej. hash de portada) refresca la instantánea que
 *  se usará como saliente cuando llega la portada real de la misma entrada.
 *  Sin movimiento (reducido/«Desactivada») el cambio es inmediato y sin capa saliente. */
export function CoverSwap({ id, version, children, className }: { id: string; version: string; children: ReactNode; className?: string }) {
  const p = useMotionPolicy()
  const [first] = useState(id)
  const [shown, setShown] = useState<Layer>({ id, version, node: children })
  const [leaving, setLeaving] = useState<Layer | null>(null)
  if (id !== shown.id) {
    setLeaving(p.instant ? null : shown)
    setShown({ id, version, node: children })
  } else if (version !== shown.version) {
    setShown({ id, version, node: children })
  }
  // Red de seguridad: si la animación no llega a completarse (pestaña oculta), retirar la capa.
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving((l) => (l === leaving ? null : l)), DURATION.standard * 1000 + 120)
    return () => clearTimeout(timer)
  }, [leaving])
  const enter = p.instant || id === first ? false : p.lite ? { opacity: 0 } : { opacity: 0, scale: 1.025 }
  return <div className={cn('relative isolate', className)}>
    {leaving && <motion.div key={`out:${leaving.id}`} aria-hidden inert className="pointer-events-none absolute inset-0 z-0"
      initial={{ opacity: 1, scale: 1 }} animate={{ opacity: 0, scale: p.lite ? 1 : 0.96 }} transition={{ duration: DURATION.view, ease: EASE.in }}
      onAnimationComplete={() => setLeaving((l) => (l === leaving ? null : l))}>{leaving.node}</motion.div>}
    <motion.div key={`in:${id}`} className="relative z-[1]" initial={enter} animate={{ opacity: 1, scale: 1 }} transition={{ duration: DURATION.standard, ease: EASE.out }}>{children}</motion.div>
  </div>
}

/** Título/artista de la entrada: solo entrada (una capa), con un pequeño retardo opcional
 *  para escalonar 2–3 regiones como máximo. */
export function TextSwap({ id, delay = 0, className, children, as = 'p', ...rest }: { id: string; delay?: number; className?: string; children: ReactNode; as?: 'p' | 'h1' | 'h2' } & Omit<HTMLMotionProps<'p'>, 'children'>) {
  const p = useMotionPolicy()
  const [first] = useState(id)
  const Tag = as === 'h1' ? motion.h1 : as === 'h2' ? motion.h2 : motion.p
  const initial = p.instant || id === first ? false : { opacity: 0, y: p.lite ? 0 : Math.min(5, p.distance) }
  return <Tag key={id} className={className} initial={initial} animate={{ opacity: 1, y: 0 }} transition={{ duration: DURATION.standard, ease: EASE.out, delay: p.lite ? 0 : delay }} {...rest}>{children}</Tag>
}
