import { describe, expect, it } from 'vitest'
import { ambientFromPixels, nearestHue, rgbToOklab } from './ambient'

/** Imagen sintética: lista de [rgb, número de píxeles]. */
const img = (...parts: [[number, number, number], number][]) => new Uint8ClampedArray(parts.flatMap(([rgb, n]) => Array.from({ length: n }, () => [...rgb, 255])).flat())
const okHue = (rgb: [number, number, number]) => { const [, a, b] = rgbToOklab(...rgb); return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 }
const near = (h: number, target: number, tol = 12) => Math.abs(((h - target + 540) % 360) - 180) <= tol

describe('color de portada (dominante, en OKLCH)', () => {
  it('portada roja con un poco de azul: rojo dominante, no violeta; azul como segundo color', () => {
    const p = ambientFromPixels(img([[200, 30, 40], 700], [[30, 60, 210], 300]))!
    expect(near(p.hue, okHue([200, 30, 40]))).toBe(true)
    expect(near(p.hue2!, okHue([30, 60, 210]))).toBe(true)
    // El promedio antiguo daba un tono intermedio (violeta, ~320°) que no estaba en la imagen.
    expect(near(p.hue, 320, 25)).toBe(false)
  })

  it('tono exacto en el espacio de la interfaz (amarillo, verde, azul)', () => {
    for (const rgb of [[230, 200, 40], [40, 170, 70], [40, 80, 220]] as [number, number, number][]) {
      expect(near(ambientFromPixels(img([rgb, 400]))!.hue, okHue(rgb), 8)).toBe(true)
    }
  })

  it('fondos casi negros o blancos y grises no tiñen el color', () => {
    const p = ambientFromPixels(img([[5, 5, 8], 800], [[250, 250, 250], 300], [[220, 60, 40], 120]))!
    expect(near(p.hue, okHue([220, 60, 40]))).toBe(true)
    expect(ambientFromPixels(img([[128, 128, 128], 500], [[20, 20, 20], 500]))).toBeNull()
  })

  it('un solo color: sin segundo tono; croma limitado (fondo nunca saturado)', () => {
    const p = ambientFromPixels(img([[255, 0, 80], 500]))!
    expect(p.hue2).toBeNull()
    expect(p.chroma).toBeLessThanOrEqual(0.11)
    expect(p.chroma).toBeGreaterThan(0.08)
  })

  it('transiciones por el camino corto del círculo', () => {
    expect(nearestHue(350, 30)).toBe(390) // 40° hacia delante, no 320° hacia atrás por el verde
    expect(nearestHue(10, 340)).toBe(-20)
    expect(nearestHue(390, 200)).toBe(560) // 390° ≡ 30°: +170° es el camino corto
    expect(Math.abs(nearestHue(725, 100) - 725)).toBeLessThanOrEqual(180)
    expect(nearestHue(null, 120)).toBe(120)
  })
})
