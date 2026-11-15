import type { CSSProperties } from 'react'
import { MAX_VOLUME } from '../../features/player/playerStore'
import { cn } from '../../lib/utils'

/** Volumen 0–200 %. Hasta 100 % es el volumen nativo; por encima, amplificación (Web Audio
 *  con limitador). Marca en 100 % y retén suave alrededor para volver fácilmente; el tramo
 *  amplificado se tiñe de cálido y muestra el porcentaje. */
export function VolumeSlider({ value, onChange, className, showLabel = true }: { value: number; onChange: (v: number) => void; className?: string; showLabel?: boolean }) {
  const pct = Math.round(value * 100)
  const boosted = value > 1.001
  return (
    <span className={cn('nz-volume relative inline-flex items-center gap-1.5', className)} data-boost={boosted || undefined}>
      <span className="relative inline-flex min-w-0 flex-1 items-center">
        <input
          type="range"
          className="nz-range w-full"
          min={0}
          max={MAX_VOLUME}
          step={0.01}
          value={value}
          onChange={(e) => {
            const v = Number(e.target.value)
            onChange(Math.abs(v - 1) < 0.04 ? 1 : v) // retén en 100 %
          }}
          aria-label="Volumen"
          aria-valuetext={`${pct} %${boosted ? ' (amplificado)' : ''}`}
          style={{ '--fill': `${(value / MAX_VOLUME) * 100}%`, '--buffer': `${(value / MAX_VOLUME) * 100}%` } as CSSProperties}
        />
        {/* Marca del 100 %: la mitad del recorrido. */}
        <span aria-hidden className="nz-volume-tick pointer-events-none absolute left-1/2 top-1/2 h-2.5 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full" />
      </span>
      {showLabel && boosted && <span className="nz-volume-label w-9 text-right text-caption font-semibold tabular-nums" aria-hidden>{pct}%</span>}
    </span>
  )
}
