import { motion } from 'motion/react'
import { useId } from 'react'
import { useMotionPolicy } from '../motion/useMotionPolicy'
import { indicator } from '../../lib/motion'
import { cn } from '../../lib/utils'

/** Interruptor accesible (role="switch"). */
export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  return (
    <label className={cn('flex cursor-pointer items-start justify-between gap-3 py-1', disabled && 'cursor-not-allowed opacity-50')}>
      <span className="min-w-0">
        <span className="block text-label text-fg">{label}</span>
        {description && <span className="block text-caption text-faint">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors duration-[var(--motion-menu)]',
          checked ? 'border-accent bg-accent' : 'border-line-strong bg-hover',
        )}
      >
        <span
          aria-hidden
          className={cn('absolute left-[2px] top-1/2 size-3.5 -translate-y-1/2 rounded-full bg-white shadow transition-transform duration-[var(--motion-menu)] ease-[var(--ease-out)]', checked && 'translate-x-4')}
        />
      </button>
    </label>
  )
}

/** Grupo de opciones exclusivas (radiogroup) con estética de píldora. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  // Indicador compartido por grupo (layoutId único por instancia): se desliza a la opción
  // elegida con transform; instantáneo con movimiento reducido o calidad baja.
  const group = useId()
  const transition = indicator(useMotionPolicy())
  return (
    <div role="radiogroup" aria-label={label} className="nz-segmented flex rounded-full p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            'relative min-w-0 flex-1 rounded-full px-2 py-1 text-caption text-muted transition-colors duration-[var(--motion-feedback)] hover:text-fg',
            value === o.id && 'text-accent-fg hover:text-accent-fg',
          )}
        >
          {value === o.id && <motion.span layoutId={`seg-${group}`} transition={transition} aria-hidden className="nz-segment-active absolute inset-0 rounded-full" />}
          <span className="relative block truncate">{o.label}</span>
        </button>
      ))}
    </div>
  )
}
