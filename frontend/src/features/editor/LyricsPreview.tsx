import { lyricsTiming, timingLabels } from '../lyrics/format'
import { useState } from 'react'
import type { LyricLine } from '../../types/api'
import { usePlayerStore } from '../player/playerStore'
import { wordProgress } from '../lyrics/timing'

/** Preview uses the existing playback clock or a manual slider, never a second audio. */
export function LyricsPreview({ lines, trackId }: { lines: LyricLine[]; trackId: string }) {
  const [manual, setManual] = useState(0)
  const [follow, setFollow] = useState(false)
  const position = usePlayerStore((s) => follow && s.current()?.id === trackId ? s.position * 1000 : 0)
  const time = follow ? position : manual
  const index = lines.findLastIndex((line) => line.time_ms <= time)
  const line = lines[index]
  const end = lines[index + 1]?.time_ms ?? (line?.words?.at(-1)?.end_ms || (line?.time_ms ?? 0) + 5000)
  const progress = line?.words ? wordProgress(line.words, time, end) : []
  const max = Math.max(1000, ...lines.map((l) => l.words?.at(-1)?.end_ms || l.time_ms + 5000))
  return <section aria-label="Vista previa de letras" className="rounded-xl border border-line bg-hover p-4">
    <p className="mb-3 text-[12px] text-muted">{timingLabels[lyricsTiming(true, lines)]}</p>
    <p className="min-h-12 text-lg leading-relaxed" aria-live="off">{line?.words?.length ? line.words.map((word, i) => <span key={i} className={progress[i] > 0 ? 'text-accent' : 'text-muted'}>{word.text}</span>) : line?.text || (index < 0 ? 'La letra comienza en unos instantes…' : 'Pausa instrumental')}</p>
    <label className="mt-2 flex items-center gap-2 text-[12px]"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Seguir la canción actual si está sonando</label>
    <label className="mt-3 grid gap-1 text-[12px] text-muted">Tiempo de vista previa: {(time / 1000).toFixed(1)} s
      <input type="range" min={0} max={max} step={50} value={Math.min(time, max)} disabled={follow} onChange={(e) => setManual(Number(e.target.value))} />
    </label>
  </section>
}
