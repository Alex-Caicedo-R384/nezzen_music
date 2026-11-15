export type VisualizerVariant = 'bars' | 'wave'

/** `gain` scales real samples (sensitivity); it never invents amplitude from silence.
 *  All movement is derived from analyser samples; silence adds no artificial amplitude. */
export function drawAudioFrame(ctx: CanvasRenderingContext2D, samples: Uint8Array, variant: VisualizerVariant, width: number, height: number, gain = 1): void {
  ctx.clearRect(0, 0, width, height)
  if (!samples.length) return
  if (variant === 'wave') {
    ctx.beginPath()
    ctx.lineWidth = Math.max(1, width / 900)
    for (let index = 0; index < samples.length; index++) {
      const x = samples.length === 1 ? 0 : index / (samples.length - 1) * width
      const y = height / 2 - Math.max(-1, Math.min(1, (samples[index] - 128) / 128 * gain)) * height / 2
      if (index === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
    return
  }
  const count = Math.min(48, samples.length)
  const step = width / count
  // Bandas logarítmicas sobre el ~70 % inferior del espectro (lo audible con energía):
  // una escala lineal dejaría casi toda la música en las primeras barras.
  const usable = Math.max(count, Math.ceil(samples.length * 0.7))
  const edge = (bar: number) => Math.min(usable, Math.round(usable ** (bar / count)) - 1)
  for (let bar = 0; bar < count; bar++) {
    const start = Math.max(bar === 0 ? 0 : edge(bar), bar)
    const end = Math.max(start + 1, edge(bar + 1))
    let total = 0
    for (let index = start; index < end; index++) total += samples[index]
    const amplitude = Math.min(1, total / (end - start) / 255 * gain)
    const barHeight = amplitude * height
    ctx.fillRect(bar * step + step * .22, height - barHeight, step * .56, barHeight)
  }
}

