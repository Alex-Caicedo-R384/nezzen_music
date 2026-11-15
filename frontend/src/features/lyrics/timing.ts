/** Las marcas llegan ordenadas y con el offset del archivo ya aplicado. El desfase
 *  local positivo retrasa las letras; currentTime ya contempla la velocidad del audio. */
export function activeLyricTime(lines: { time_ms: number }[], position: number, offset: number): number | null {
  const at = position * 1000 - offset
  let lo = 0
  let hi = lines.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (lines[mid].time_ms <= at) lo = mid + 1
    else hi = mid
  }
  return lo > 0 ? lines[lo - 1].time_ms : null
}

export function lyricSeekTime(time: number, offset: number, duration = Infinity): number {
  return Math.max(0, Math.min((time + offset) / 1000, duration > 0 ? duration : Infinity))
}

/** Progreso 0–1 de cada palabra en el instante `at` (ms, ya sin desfase local). */
export function wordProgress(words: { start_ms: number; end_ms: number }[], at: number, lineEnd: number): number[] {
  return words.map((w, i) => {
    // Sin cierre explícito, la palabra dura hasta la siguiente o el fin de la línea.
    const end = w.end_ms > w.start_ms ? w.end_ms : words[i + 1]?.start_ms ?? lineEnd
    if (at >= end) return 1
    if (at <= w.start_ms) return 0
    return (at - w.start_ms) / Math.max(1, end - w.start_ms)
  })
}
