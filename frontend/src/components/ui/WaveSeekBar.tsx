import { motion } from 'motion/react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useMotionPolicy } from '../motion/useMotionPolicy'
import { useSettingsStore } from '../../features/settings/useSettingsStore'
import { DURATION, EASE } from '../../lib/motion'
import { cn } from '../../lib/utils'
import { GEOMETRY, LAYERS, WAVE_AMPLITUDE, ribbonPath, type SeekVariant } from './waveGeometry'
import { subscribeWave, wavePhase } from './waveClock'

const fmt = (s: number) => {
  if (!Number.isFinite(s) || s < 0) s = 0
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60)
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

/** Barra de progreso al estilo One UI 9 (línea base + cinta translúcida multicolor sobre
 *  ella + indicador de color con anillo blanco) o clásica (solo línea), según la preferencia.
 *  Slider accesible propio con Pointer Events: el arrastre muestra la posición al instante y
 *  hace UN seek al soltar (no inunda el motor). La onda es solo visual: la posición
 *  horizontal es exactamente `value / max`. Un cambio de `trackKey` durante el arrastre lo
 *  cancela sin saltar en la canción nueva. */
export function WaveSeekBar({ value, max, buffer = 0, rate = 1, playing, buffering = false, disabled = false, onSeek, trackKey, variant = 'standard', label = 'Posición de la canción', className }: {
  value: number
  max: number
  buffer?: number
  /** Velocidad de la canción (para interpolar el avance entre actualizaciones). */
  rate?: number
  playing: boolean
  buffering?: boolean
  disabled?: boolean
  onSeek: (seconds: number) => void
  trackKey?: string
  variant?: SeekVariant
  label?: string
  className?: string
}) {
  const base = GEOMETRY[variant]
  const style = useSettingsStore((s) => s.progressStyle)
  const intensity = useSettingsStore((s) => s.waveIntensity)
  const policy = useMotionPolicy()
  const gradient = useId()
  const box = useRef<HTMLDivElement>(null)
  const layers = useRef<(SVGPathElement | null)[]>([])
  const [width, setWidth] = useState(0)
  // Longitud de loma proporcional al ANCHO TOTAL (no al tramo reproducido): ~2,5 lomas por
  // barra, como en la referencia, a 200, 320, 600 o 1000 px, y la forma no se deforma al avanzar.
  const g = useMemo(() => ({ ...base, hump: Math.min(440, Math.max(base.hump * 0.75, width * 0.4)) }), [base, width])
  // El arrastre recuerda la canción en la que empezó: si cambia, deja de contar (sin seek).
  const [dragState, setDragState] = useState<{ v: number; key?: string } | null>(null)
  const drag = dragState && dragState.key === trackKey ? dragState.v : null
  const setDrag = (v: number | null) => setDragState(v === null ? null : { v, key: trackKey })
  const [hover, setHover] = useState(false)
  const off = disabled || !(max > 0)
  const shown = Math.min(Math.max(drag ?? value, 0), max > 0 ? max : 0)
  const pct = max > 0 ? shown / max : 0
  const bufPct = max > 0 ? Math.min(1, Math.max(pct, buffer / max)) : 0
  const amp = style === 'classic' ? 0 : WAVE_AMPLITUDE[intensity]
  const end = width * pct
  // Línea base algo por debajo del centro: la cinta se eleva sobre ella y el conjunto
  // (cinta + línea + indicador) queda centrado en el área táctil. Caja de layout fija.
  const baseY = g.hit / 2 + g.ribbon * 0.3

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)))
    ro.observe(el)
    setWidth(Math.round(el.getBoundingClientRect().width || el.offsetWidth))
    return () => ro.disconnect()
  }, [])

  // Estado vivo en refs: el reloj compartido lo lee sin renders de React. El progreso y la
  // fase son independientes: el progreso solo revela la cinta; la fase solo la deforma.
  // Entre actualizaciones de tiempo del audio (~4/s) la posición se interpola con el reloj
  // real y la velocidad de la canción (máx. 0,6 s): avance continuo, no a saltitos. Cada
  // actualización real la corrige; el valor de verdad sigue siendo el del reproductor.
  const live = useRef({ shown, max, width, amp, rate, stamp: 0, predict: false })
  const els = useRef<{ played: SVGLineElement | null; rest: SVGLineElement | null; buffer: SVGLineElement | null; thumb: SVGCircleElement | null; grads: (SVGLinearGradientElement | null)[] }>({ played: null, rest: null, buffer: null, thumb: null, grads: [] })
  const draw = useCallback((phase: number) => {
    const l = live.current
    const ahead = l.predict ? Math.min(600, Math.max(0, performance.now() - l.stamp)) / 1000 * l.rate : 0
    const p = l.max > 0 ? Math.min(1, Math.max(0, (l.shown + ahead) / l.max)) : 0
    const e = l.width * p
    layers.current.forEach((el, i) => el?.setAttribute('d', ribbonPath(i, e, baseY, g, l.amp, phase, 1)))
    if (!l.predict) return // estático: React ya pintó línea, indicador y pendiente
    const x = e.toFixed(2), r = Number(els.current.thumb?.getAttribute('r') ?? g.thumb)
    els.current.played?.setAttribute('x2', x)
    els.current.thumb?.setAttribute('cx', x)
    const restX = Math.min(l.width, e + r + 4).toFixed(2)
    els.current.rest?.setAttribute('x1', restX)
    els.current.buffer?.setAttribute('x1', restX)
    els.current.grads.forEach((gr) => gr?.setAttribute('x2', String(Math.max(e, 1))))
  }, [baseY, g])
  const predict = playing && !off && drag === null && !policy.instant
  useLayoutEffect(() => {
    Object.assign(live.current, { shown, max, width, amp, rate, stamp: performance.now(), predict })
    draw(wavePhase()) // posición, tamaño o estilo nuevos: misma fase, sin saltos
  }, [draw, shown, max, width, amp, rate, predict])

  // Sonando (también mientras se arrastra): la barra se une al reloj común. En pausa, sin
  // canción, en clásica o con movimiento reducido no se suscribe: la cinta queda congelada
  // en su última fase y continúa desde ahí. Las actualizaciones de tiempo no recrean nada.
  // También en clásica: el reloj mueve el indicador con fluidez aunque no haya cinta.
  const animate = playing && !off && !policy.instant
  useEffect(() => {
    if (!animate) return
    return subscribeWave({ draw, visible: () => { const el = box.current; return !!el && (el.checkVisibility?.({ visibilityProperty: true }) ?? true) } })
  }, [animate, draw])

  const valueAt = (clientX: number) => {
    const r = box.current!.getBoundingClientRect()
    return Math.min(1, Math.max(0, (clientX - r.left) / (r.width || 1))) * max
  }
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (off || (e.pointerType === 'mouse' && e.button !== 0)) return
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    // Foco para poder seguir con el teclado, sin el anillo de foco de teclado tras un clic.
    e.currentTarget.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
    setDrag(valueAt(e.clientX))
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => { if (drag !== null) setDrag(valueAt(e.clientX)) }
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (drag === null) { setDragState(null); return }
    const v = valueAt(e.clientX)
    setDrag(null)
    onSeek(v)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (off) return
    const step = e.shiftKey ? 15 : 5
    const next = { ArrowRight: value + step, ArrowUp: value + step, ArrowLeft: value - step, ArrowDown: value - step, PageUp: value + max * 0.1, PageDown: value - max * 0.1, Home: 0, End: max }[e.key]
    if (next === undefined) return
    e.preventDefault()
    onSeek(Math.min(max, Math.max(0, next)))
  }

  const thumbR = drag !== null ? g.thumb + 1.5 : hover ? g.thumb + 0.75 : g.thumb
  const quick = policy.instant ? { duration: 0 } : { duration: DURATION.feedback, ease: EASE.out }
  return (
    <div
      ref={box}
      role="slider"
      tabIndex={off ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max > 0 ? Math.round(max) : 0}
      aria-valuenow={Math.round(shown)}
      aria-valuetext={max > 0 ? `${fmt(shown)} de ${fmt(max)}` : 'Sin canción'}
      aria-disabled={off || undefined}
      aria-busy={buffering || undefined}
      data-style={style}
      data-state={off ? 'disabled' : drag !== null ? 'seeking' : buffering ? 'buffering' : playing ? 'playing' : 'paused'}
      className={cn('nz-seek group relative min-w-0 flex-1 touch-none select-none rounded-full outline-none', off ? 'cursor-default' : 'cursor-pointer', className)}
      style={{ height: g.hit }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDrag(null)}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onKeyDown={onKeyDown}
    >
      {width > 0 && (
        <svg width={width} height={g.hit} viewBox={`0 0 ${width} ${g.hit}`} aria-hidden className="pointer-events-none absolute inset-0 overflow-visible">
          <defs>
            {/* Espectro de color de la portada a lo largo del tramo reproducido (una por capa). */}
            {LAYERS.map((_, i) => (
              <linearGradient key={i} ref={(el) => { els.current.grads[i] = el }} id={`${gradient}-${i}`} gradientUnits="userSpaceOnUse" x1={0} x2={Math.max(end, 1)} y1={0} y2={0}>
                <stop offset="0" className={`nz-seek-l${i}a`} />
                <stop offset="1" className={`nz-seek-l${i}b`} />
              </linearGradient>
            ))}
          </defs>
          {/* Pendiente: línea gris recta, mismo grosor; el tramo ya cargado, algo más visible. */}
          <line ref={(el) => { els.current.rest = el }} x1={Math.min(width, end + thumbR + 4)} x2={width} y1={baseY} y2={baseY} strokeWidth={g.line} strokeLinecap="round" className="nz-seek-rest" />
          {bufPct > pct && <line ref={(el) => { els.current.buffer = el }} x1={Math.min(width, end + thumbR + 4)} x2={Math.max(end + thumbR + 4, width * bufPct)} y1={baseY} y2={baseY} strokeWidth={g.line} strokeLinecap="round" className={cn('nz-seek-buffer', buffering && 'nz-seek-buffer-busy')} />}
          {/* Cinta translúcida (de atrás a delante), siempre por encima de la línea base. */}
          {LAYERS.map((_, i) => <path key={i} ref={(el) => { layers.current[i] = el }} fill={`url(#${gradient}-${i})`} className={`nz-seek-layer nz-seek-layer-${i}`} />)}
          {/* Línea base del tramo reproducido: color principal de la portada. */}
          {end > 0.5 && <line ref={(el) => { els.current.played = el }} x1={0} x2={end} y1={baseY} y2={baseY} strokeWidth={g.line} strokeLinecap="round" className="nz-seek-played" />}
          {!off && (
            <motion.circle ref={(el) => { els.current.thumb = el }} cx={end} cy={baseY} className="nz-seek-thumb" initial={false} animate={{ r: thumbR }} transition={quick} />
          )}
          {buffering && !off && !policy.instant && (
            <motion.circle cx={end} cy={baseY} r={g.thumb + 5} fill="none" strokeWidth={1.5} className="nz-seek-halo"
              initial={{ opacity: 0.6, scale: 0.8 }} animate={{ opacity: 0, scale: 1.4 }} transition={{ duration: 1.1, repeat: Infinity, ease: 'easeOut' }} style={{ transformOrigin: `${end}px ${baseY}px` }} />
          )}
        </svg>
      )}
    </div>
  )
}
