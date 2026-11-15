import type { LyricLine } from '../../types/api'

export type LyricsTiming = 'plain' | 'line' | 'word' | 'mixed'
export const timingLabels: Record<LyricsTiming, string> = {
  plain: 'Texto sin sincronizar',
  line: 'Sincronizada por línea',
  word: 'Palabra por palabra',
  mixed: 'Por palabra · parcial',
}
export const timingHints: Record<LyricsTiming, string> = {
  plain: 'Esta versión no contiene tiempos. Puedes leerla, pero no seguirá la canción.',
  line: 'Se ilumina cada frase completa. Esta versión no contiene tiempos por palabra.',
  word: 'Contiene tiempos por palabra para el resaltado de karaoke.',
  mixed: 'Algunas frases tienen tiempos por palabra; el resto se sigue por línea.',
}

/** Playback uses parsed data; enrichment/source is independent of timing. */
export function lyricsTiming(synced: boolean, lines: LyricLine[]): LyricsTiming {
  if (!synced) return 'plain'
  const text = lines.filter((line) => line.text.trim())
  const words = text.filter((line) => line.words?.some((word) => word.text.trim())).length
  return words ? words === text.length ? 'word' : 'mixed' : 'line'
}

/** Draft indication only. The backend still validates before preview/save. */
export function detectLyricsTiming(content: string): LyricsTiming {
  const lines = content.split(/\r?\n/).filter((line) => /^\s*\[\d+:[0-5]\d(?:\.\d{1,3})?\]/.test(line))
  if (!lines.length) return 'plain'
  const text = lines.map((line) => line.replace(/^(?:\s*\[\d+:[0-5]\d(?:\.\d{1,3})?\])+/, ''))
    .filter((line) => line.replace(/<\d+:[0-5]\d(?:\.\d{1,3})?>/g, '').trim())
  const words = text.filter((line) => !line.startsWith('[nezzen:literal-v1]') && /<\d+:[0-5]\d(?:\.\d{1,3})?>[^<\n]*\S/.test(line)).length
  return words ? words === text.length ? 'word' : 'mixed' : 'line'
}
