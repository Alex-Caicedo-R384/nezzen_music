import { useEffect, useState } from 'react'

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
/** sRGB (0–255) → OKLab. Mismo espacio que usa la interfaz (oklch()), sin aproximaciones. */
export function rgbToOklab(r8: number, g8: number, b8: number): [number, number, number] {
  const r = toLinear(r8 / 255), g = toLinear(g8 / 255), b = toLinear(b8 / 255)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}

const BINS = 24 // 15° por cubeta de tono

/** Paleta ambiental de una miniatura: color DOMINANTE (no el promedio de todos, que en
 *  portadas con varios colores daba un tono intermedio que no estaba en la imagen) y, si
 *  existe, un segundo color importante. Calculado en OKLab/OKLCH, el mismo espacio que la
 *  interfaz. Casi negros, casi blancos y grises no cuentan. El croma se limita (≤ 0,11)
 *  para que el fondo nunca resulte saturado. Null si la portada no tiene color. */
export function ambientFromPixels(data: Uint8ClampedArray): { hue: number; chroma: number; vivid: number; hue2: number | null } | null {
  const w = new Float64Array(BINS), sa = new Float64Array(BINS), sb = new Float64Array(BINS)
  let pixels = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue
    pixels++
    const [L, a, b] = rgbToOklab(data[i], data[i + 1], data[i + 2])
    const C = Math.hypot(a, b)
    if (C < 0.035 || L < 0.18 || L > 0.96) continue
    // Peso: colorido real y presencia (los tonos medios pesan más que los muy oscuros).
    const weight = C * (0.4 + Math.min(L, 0.8))
    const h = (Math.atan2(b, a) * 180) / Math.PI
    const bin = Math.floor((((h % 360) + 360) % 360) / (360 / BINS)) % BINS
    w[bin] += weight; sa[bin] += a * weight; sb[bin] += b * weight
  }
  if (!pixels) return null
  // Suavizado circular: cada cubeta suma la mitad de sus vecinas (tonos frontera).
  const score = Array.from({ length: BINS }, (_, k) => w[k] + 0.5 * (w[(k + 1) % BINS] + w[(k + BINS - 1) % BINS]))
  const total = w.reduce((x, y) => x + y, 0)
  // Portada sin color apreciable (menos de ~4 % de píxeles con color): sin tono.
  if (total / pixels < 0.006) return null
  const top = score.indexOf(Math.max(...score))
  const cluster = (k: number) => {
    let A = 0, B = 0, W = 0
    for (const d of [-1, 0, 1]) { const j = (k + d + BINS) % BINS; A += sa[j]; B += sb[j]; W += w[j] }
    return { a: A / W, b: B / W, w: W }
  }
  const main = cluster(top)
  const hue = Math.round((((Math.atan2(main.b, main.a) * 180) / Math.PI) + 360) % 360)
  const C = Math.hypot(main.a, main.b)
  // Segundo color: al menos 45° del principal y con ≥ 30 % de su peso.
  let hue2: number | null = null
  let best = 0
  for (let k = 0; k < BINS; k++) {
    const dist = Math.min(Math.abs(k - top), BINS - Math.abs(k - top)) * (360 / BINS)
    if (dist >= 45 && score[k] > best) { best = score[k]; hue2 = k }
  }
  if (hue2 !== null && best >= 0.3 * score[top]) {
    const sec = cluster(hue2)
    hue2 = Math.round((((Math.atan2(sec.b, sec.a) * 180) / Math.PI) + 360) % 360)
  } else hue2 = null
  // Croma ambiental: proporcional al croma real del color dominante, entre 0,035 y 0,11.
  const chroma = Math.round(Math.min(0.11, Math.max(0.035, 0.02 + C * 0.42)) * 1000) / 1000
  // Croma para Cine (inmersivo): más colorido, proporcional al colorido real de la portada.
  const vivid = Math.round(Math.min(0.17, Math.max(0.05, 0.03 + C * 0.7)) * 1000) / 1000
  return { hue, chroma, vivid, hue2 }
}

/** Luminancia relativa media (0 = negro, 1 = blanco), independiente del tono: las
 *  portadas muy claras suelen estar poco saturadas y no tienen tono dominante. */
export function lightnessFromPixels(data: Uint8ClampedArray): number {
  let total = 0
  let n = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue
    total += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255
    n++
  }
  return n ? Math.round((total / n) * 100) / 100 : 0
}

/** ``hue``/``chroma`` son null si la portada no tiene un tono dominante (grises). */
export type ArtworkAmbient = { hue: number | null; chroma: number | null; vivid: number | null; hue2: number | null; light: number }
// Compartida por biblioteca y Cine: una lectura de la miniatura local por URL.
const cache = new Map<string, Promise<ArtworkAmbient | null>>() // v2: color dominante OKLab

export function loadArtworkAmbient(url: string): Promise<ArtworkAmbient | null> {
  const previous = cache.get(url)
  if (previous) return previous
  const pending = new Promise<ArtworkAmbient | null>((resolve) => {
    const img = new Image()
    img.decoding = 'async'
    img.onerror = () => resolve(null)
    img.onload = () => {
      try {
        const c = document.createElement('canvas')
        c.width = c.height = 32
        const ctx = c.getContext('2d', { willReadFrequently: true })
        if (!ctx) return resolve(null)
        ctx.drawImage(img, 0, 0, 32, 32)
        const pixels = ctx.getImageData(0, 0, 32, 32).data
        const tone = ambientFromPixels(pixels)
        resolve({ hue: tone?.hue ?? null, chroma: tone?.chroma ?? null, vivid: tone?.vivid ?? null, hue2: tone?.hue2 ?? null, light: lightnessFromPixels(pixels) })
      } catch { resolve(null) }
    }
    img.src = url
  })
  if (cache.size >= 128) cache.delete(cache.keys().next().value!)
  cache.set(url, pending)
  return pending
}

/** No modifica el ambiente de la biblioteca ni vuelve a consultar Google Drive. */
export function useArtworkAmbient(url: string | null): ArtworkAmbient | null {
  const [result, setResult] = useState<{ url: string; value: ArtworkAmbient | null } | null>(null)
  useEffect(() => {
    if (!url) return
    let cancelled = false
    void loadArtworkAmbient(url).then((value) => { if (!cancelled) setResult({ url, value }) })
    return () => { cancelled = true }
  }, [url])
  return url && result?.url === url ? result.value : null
}

/** Tono equivalente a `next` más cercano a `prev` (puede salir de 0–360; oklch lo acepta).
 *  Las variables de tono se interpolan como números: sin esto, de 350° (rojo) a 30°
 *  (naranja) la transición recorría verdes y azules en vez de dar el paso corto. */
export function nearestHue(prev: number | null | undefined, next: number): number {
  if (prev == null || !Number.isFinite(prev)) return next
  return prev + ((((next - prev) % 360) + 540) % 360) - 180
}

let lastHue: number | null = null
function setAmbient(v: ArtworkAmbient | null) {
  const root = document.documentElement.style
  if (!v || v.hue === null || v.chroma === null) {
    root.removeProperty('--ambient-h')
    root.removeProperty('--ambient-c')
    root.removeProperty('--cover-accent-h')
    return
  }
  lastHue = nearestHue(lastHue, v.hue)
  root.setProperty('--ambient-h', String(lastHue))
  // Acento de toda la interfaz = color de la canción que suena (no de la seleccionada).
  if (appliedPriority >= 2) root.setProperty('--cover-accent-h', String(lastHue))
  else root.removeProperty('--cover-accent-h')
  root.setProperty('--ambient-c', String(v.chroma))
}

// Varias superficies proponen un ambiente (la canción que suena, la del panel de
// detalles). Gana la de mayor prioridad que tenga portada; así no compiten ni parpadean.
const sources = new Map<symbol, { url: string | null; priority: number }>()
let applied: string | null | undefined
let appliedPriority = 0
function applyAmbient() {
  let best: { url: string | null; priority: number } | null = null
  for (const source of sources.values()) if (source.url && (!best || source.priority > best.priority)) best = source
  const url = best?.url ?? null
  if (url === applied) return
  applied = url
  appliedPriority = best?.priority ?? 0
  if (!url) return setAmbient(null)
  // Se conserva el tono anterior hasta tener el nuevo: transición continua, sin flash al acento.
  void loadArtworkAmbient(url).then((value) => { if (applied === url) setAmbient(value) })
}

/** Tiñe suavemente el fondo con el color de la portada (o vuelve al acento sin portada).
 *  ``priority``: 2 = canción en reproducción, 1 = selección del panel. */
export function useAmbientColor(thumbUrl: string | null, priority = 1) {
  useEffect(() => {
    const key = Symbol('ambient')
    sources.set(key, { url: thumbUrl, priority })
    applyAmbient()
    return () => {
      sources.delete(key)
      applyAmbient()
    }
  }, [thumbUrl, priority])
}
