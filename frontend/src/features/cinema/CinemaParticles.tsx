import { useEffect, useRef } from 'react'
import { rise } from './particleMotion'
import { liveEnergy, subscribeAudioFrames } from './audioFrames'

/** Polvo lento ascendente. El audio solo modula luz y tamaño, nunca la dirección.
 * Usa el bucle compartido, sin React por fotograma ni otro rAF. */
export function CinemaParticles({ hue }: { hue: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const hueRef = useRef(hue)
  useEffect(() => { hueRef.current = hue }, [hue])
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    let w = 0, h = 0
    let hueDrawn = NaN // redimensionar el lienzo reinicia su color
    // Puntos diminutos y desenfocados por naturaleza: 1× basta y en 2K/4K cuesta 4× menos.
    const dpr = 1
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      hueDrawn = NaN
    }
    resize()
    const ro = new ResizeObserver(resize); ro.observe(canvas)
    const N = 56
    const ps = Array.from({ length: N }, () => ({
      x: Math.random(), y: Math.random(), speed: 0.0055 + Math.random() * 0.008,
      drift: 0.0003 + Math.random() * 0.0004,
      r: 0.6 + Math.random() * 1.6, a: 0.15 + Math.random() * 0.28, tw: Math.random() * Math.PI * 2,
    }))
    ;(window as unknown as { __nzEnergy?: typeof liveEnergy }).__nzEnergy = liveEnergy
    let last = performance.now()
    const stop = subscribeAudioFrames((_a, now) => {
      const elapsed = now - last
      const dt = Math.min(60, elapsed) / 16.7
      last = now
      const bass = liveEnergy.bass, treble = liveEnergy.treble
      ctx.clearRect(0, 0, w, h)
      if (hueRef.current !== hueDrawn) { hueDrawn = hueRef.current; ctx.fillStyle = `oklch(0.92 0.06 ${hueDrawn})` }
      for (const p of ps) {
        // Ascenso constante con sutil impulso de graves; deriva lateral ondulante
        p.y = rise(p.y, p.speed * (1 + bass * 0.35), elapsed)
        p.tw += 0.018 * dt
        p.x = (p.x + Math.sin(p.tw) * p.drift * dt + 1) % 1
        const alpha = Math.min(0.75, p.a * (0.7 + 0.3 * Math.sin(p.tw)) + treble * 0.32)
        ctx.globalAlpha = alpha
        ctx.beginPath()
        ctx.arc(p.x * w, p.y * h, p.r * (1 + bass * 0.5), 0, Math.PI * 2)
        ctx.fill()
      }
    }, 30)
    return () => { stop(); ro.disconnect() }
  }, [])
  return <canvas ref={ref} className="cinema-particles" aria-hidden />
}
