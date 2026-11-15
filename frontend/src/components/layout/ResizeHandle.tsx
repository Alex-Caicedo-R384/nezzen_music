import { useCallback } from 'react'

interface Props {
  /** 'left': el panel crece al arrastrar hacia la izquierda (panel derecho). */
  edge?: 'right' | 'left'
  label?: string
  width: number
  min: number
  max: number
  onChange: (width: number) => void
}

export function ResizeHandle({ width, min, max, onChange, edge = 'right', label = 'Redimensionar barra lateral' }: Props) {
  const dir = edge === 'left' ? -1 : 1
  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      const startX = e.clientX
      const startW = width
      const move = (ev: PointerEvent) => onChange(startW + dir * (ev.clientX - startX))
      const up = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
    },
    [width, onChange, dir],
  )
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') onChange(width - 16 * dir)
        if (e.key === 'ArrowRight') onChange(width + 16 * dir)
      }}
      className="mx-[3px] h-full w-[2px] shrink-0 cursor-col-resize rounded-full bg-transparent transition-colors hover:bg-accent focus-visible:bg-accent"
    />
  )
}
