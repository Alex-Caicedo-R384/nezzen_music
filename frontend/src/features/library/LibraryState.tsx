import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'

interface Action { label: string; onClick: () => void }

/** Estado vacío, de carga o de error de la biblioteca (tabla y rejillas). Mismo lenguaje
 *  visual de E4: orbe con halo ambiental, jerarquía clara y acciones explícitas. */
export function LibraryState({ icon, title, text, action, secondary, tone = 'neutral', busy }: {
  icon: ReactNode
  title: string
  text: ReactNode
  action?: Action
  secondary?: Action
  tone?: 'neutral' | 'error'
  busy?: boolean
}) {
  return <div className="nz-state" role={tone === 'error' ? 'alert' : 'status'} aria-busy={busy || undefined}>
    <div className={cn('nz-state-orb', tone === 'error' && 'nz-state-orb-error')} aria-hidden>{icon}</div>
    <h2 className="nz-state-title">{title}</h2>
    <p className="nz-state-text">{text}</p>
    {(action || secondary) && <div className="nz-state-actions">
      {action && <button className="nz-btn-primary" onClick={action.onClick}>{action.label}</button>}
      {secondary && <button className="nz-btn-ghost" onClick={secondary.onClick}>{secondary.label}</button>}
    </div>}
  </div>
}
