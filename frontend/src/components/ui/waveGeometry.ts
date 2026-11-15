import type { WaveIntensity } from '../../features/settings/useSettingsStore'

/** Geometría de la barra de progreso inspirada en Samsung One UI 9 (medida sobre capturas
 *  de referencia, no código de Samsung):
 *  - Tramo reproducido = línea base recta del color de la portada + una «cinta» translúcida
 *    de 3 capas que se eleva SOBRE la línea (nunca por debajo), con 1–3 lomas anchas.
 *  - Altura máxima de la cinta ≈ 2,5–3 × grosor de la línea; indicador ≈ 3 × grosor, círculo
 *    de color con anillo blanco; pendiente = línea gris recta, mismo grosor.
 *  - La cinta nace plana cerca del inicio y se apaga justo antes del indicador. */
export type SeekVariant = 'compact' | 'standard' | 'cinema'

export interface SeekGeometry { hit: number; line: number; thumb: number; ribbon: number; hump: number }
// line: grosor de las líneas · thumb: radio del indicador · ribbon: altura máx. de la cinta ·
// hump: longitud base de una loma (px, coordenadas de la barra completa).
export const GEOMETRY: Record<SeekVariant, SeekGeometry> = {
  compact: { hit: 32, line: 4, thumb: 6.5, ribbon: 11.5, hump: 140 },
  standard: { hit: 36, line: 4.5, thumb: 7.5, ribbon: 13, hump: 165 },
  cinema: { hit: 42, line: 5, thumb: 8.5, ribbon: 16.5, hump: 220 },
}
/** Multiplicador de la altura de la cinta según la preferencia. */
export const WAVE_AMPLITUDE: Record<WaveIntensity, number> = { soft: 0.72, medium: 1, intense: 1.3 }

/** Capas de la cinta, de atrás (más alta y clara) a delante (más baja y saturada). Cada una
 *  tiene su propia longitud de loma y velocidad de deriva (en sentidos distintos): al
 *  superponerse forman el aspecto de «seda» de la referencia en lugar de una onda regular. */
export const LAYERS = [
  { height: 1, lenK: 1, base: 0.62, swing: 0.45, speed: 1, offset: 0 },
  { height: 0.8, lenK: 0.68, base: 0.55, swing: 0.5, speed: -0.75, offset: 2.1 },
  { height: 0.48, lenK: 1.45, base: 0.6, swing: 0.45, speed: 0.55, offset: 4.2 },
] as const

export const smooth = (e0: number, e1: number, x: number) => {
  if (e1 <= e0) return x >= e1 ? 1 : 0
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** Envolvente de la cinta para un tramo reproducido de `end` px: sube desde el inicio, se
 *  mantiene y cae a 0 antes del indicador. Las longitudes de subida y bajada son FIJAS (de la
 *  loma, no del progreso): al avanzar la canción el inicio no se estira y el final viaja con el
 *  indicador sin deformarse. Con progresos cortos la altura total crece poco a poco. */
export function envelope(x: number, end: number, g: SeekGeometry): number {
  const rise = g.hump * 0.32
  const fall = g.hump * 0.2
  const stop = end - g.thumb * 1.15
  return smooth(0, 44, end) * smooth(2, 2 + rise, x) * smooth(0, fall, stop - x)
}

/** Altura (px, hacia arriba) de una capa en `x` (coordenadas de la barra completa). `phase` en
 *  radianes (reloj compartido, independiente del progreso); `level` escala la cinta (1 normal). */
export function layerHeight(i: number, x: number, end: number, g: SeekGeometry, amp: number, phase: number, level: number): number {
  const L = LAYERS[i]
  const k = (2 * Math.PI) / (g.hump * L.lenK)
  // Loma ancha + armónico a 2,3× (asimetría). El exponente 1,6 afila las crestas y ensancha
  // los valles, como los pliegues de seda de la referencia (no una sinusoide redonda).
  const p = phase * L.speed
  // Modulación local lenta (fase propia): las crestas cambian de forma poco a poco en su sitio
  // en vez de trasladarse en bloque. Determinista: misma fase → misma forma (sin ruido).
  const m = 0.55 * Math.sin(0.41 * k * x + phase * 0.37 + L.offset * 1.3)
  const raw = L.base + L.swing * (0.74 * Math.sin(k * x - p - L.offset + m) + 0.26 * Math.sin(2.3 * k * x + p * 0.6 + L.offset))
  // Suelo de 0,3: los valles no llegan a cero, la cinta es continua como en la referencia.
  const shape = 0.3 + 0.7 * Math.pow(Math.min(1, Math.max(0, raw)), 1.6)
  return Math.max(0, g.ribbon * amp * level * L.height * envelope(x, end, g) * shape)
}

/** Curva cerrada de una capa: borde superior suavizado (Catmull-Rom → Bézier cúbica) y base
 *  sobre la línea. Devuelve '' si no hay nada visible. */
export function ribbonPath(i: number, end: number, baseY: number, g: SeekGeometry, amp: number, phase: number, level: number): string {
  const stop = end - g.thumb * 1.15
  if (stop <= 4 || amp <= 0 || level <= 0) return ''
  // Rejilla FIJA de la barra (cada 6 px desde 0) + el extremo: al avanzar el progreso los
  // puntos ya dibujados no se mueven (antes se remuestreaba todo y la curva temblaba).
  const pts: [number, number][] = []
  for (let x = 0; x < stop; x += 6) pts.push([x, baseY - layerHeight(i, x, end, g, amp, phase, level)])
  pts.push([stop, baseY - layerHeight(i, stop, end, g, amp, phase, level)])
  let d = `M${pts[0][0].toFixed(1)} ${baseY.toFixed(2)} L${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(2)}`
  for (let j = 0; j < pts.length - 1; j++) {
    const p0 = pts[Math.max(0, j - 1)], p1 = pts[j], p2 = pts[j + 1], p3 = pts[Math.min(pts.length - 1, j + 2)]
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += ` C${c1x.toFixed(1)} ${Math.min(baseY, c1y).toFixed(2)} ${c2x.toFixed(1)} ${Math.min(baseY, c2y).toFixed(2)} ${p2[0].toFixed(1)} ${p2[1].toFixed(2)}`
  }
  return `${d} L${stop.toFixed(1)} ${baseY.toFixed(2)} Z`
}
