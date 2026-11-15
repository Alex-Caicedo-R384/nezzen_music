import { useEffect, useRef } from 'react'
import { claimAnalysis, subscribeAudioFrames } from './audioFrames'
import { drawAudioFrame, type VisualizerVariant } from './canvasFrame'

interface AudioVisualizerProps {
  enabled: boolean
  variant: VisualizerVariant
  sensitivity?: number
  onUnavailable?: (message: string) => void
}

export function AudioVisualizer({ enabled, variant, sensitivity = 1, onUnavailable }: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const unavailableRef = useRef(onUnavailable)
  const gainRef = useRef(sensitivity)
  useEffect(() => { gainRef.current = sensitivity }, [sensitivity])
  useEffect(() => { unavailableRef.current = onUnavailable }, [onUnavailable])
  // Mientras está activo, el visualizador es un consumidor declarado del analizador.
  useEffect(() => (enabled ? claimAnalysis() : undefined), [enabled])
  useEffect(() => {
    if (!enabled) return
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) {
      unavailableRef.current?.('Este navegador no permite mostrar el visualizador.')
      return
    }
    let samples = new Uint8Array(0)
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const resize = () => {
      const bounds = canvas.getBoundingClientRect()
      const ratio = Math.min(globalThis.devicePixelRatio || 1, 1.5)
      canvas.width = Math.min(2048, Math.max(1, Math.round((bounds.width || canvas.clientWidth || 600) * ratio)))
      canvas.height = Math.min(512, Math.max(1, Math.round((bounds.height || canvas.clientHeight || 160) * ratio)))
      context.fillStyle = context.strokeStyle = getComputedStyle(canvas).color || '#fff'
    }
    resize()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize)
    observer?.observe(canvas)
    // Bucle compartido: 30 fps, o dos instantáneas por segundo con movimiento reducido.
    let frames = 0
    const stop = subscribeAudioFrames((analyser) => {
      // El color sigue a la portada (variable CSS): se relee una vez por segundo, no por fotograma.
      if (++frames % 30 === 0) context.fillStyle = context.strokeStyle = getComputedStyle(canvas).color || '#fff'
      if (!analyser) {
        context.clearRect(0, 0, canvas.width, canvas.height)
        stop()
        unavailableRef.current?.('El visualizador se ha desactivado; la reproducción continúa.')
        return
      }
      const length = variant === 'wave' ? analyser.fftSize : analyser.frequencyBinCount
      if (samples.length !== length) samples = new Uint8Array(length)
      if (variant === 'wave') analyser.getByteTimeDomainData(samples)
      else analyser.getByteFrequencyData(samples)
      drawAudioFrame(context, samples, variant, canvas.width, canvas.height, gainRef.current)
    }, reduced ? 2 : 30)
    return () => {
      stop()
      observer?.disconnect()
      context.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [enabled, variant])
  return enabled ? <canvas ref={canvasRef} className="cinema-visualizer" aria-hidden="true" data-testid="cinema-visualizer" /> : null
}
