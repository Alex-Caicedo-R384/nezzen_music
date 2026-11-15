import { type CSSProperties, useEffect, useState } from 'react'
import type { LyricWord } from '../../types/api'
import { usePlayerStore } from '../player/playerStore'
import { wordProgress } from './timing'

/** timeupdate llega ~4 veces por segundo: entre reportes se interpola con el reloj
 *  del navegador solo mientras suena. Nunca toca el <audio>. */
function useSmoothPosition(trackId: string): number {
  const position = usePlayerStore((s) => s.position)
  const playing = usePlayerStore((s) => s.status === 'playing')
  const rate = usePlayerStore((s) => s.speedFor(trackId))
  // El avance interpolado se asocia al reporte del que parte; uno nuevo lo anula.
  const [ahead, setAhead] = useState({ from: position, seconds: 0 })
  useEffect(() => {
    if (!playing) return
    const base = performance.now()
    let frame = requestAnimationFrame(function tick(t) {
      // Tope de 1 s: si el reporte se retrasa (pestaña en segundo plano) no se adelanta.
      setAhead({ from: position, seconds: Math.min(1, ((t - base) / 1000) * rate) })
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [position, playing, rate])
  return playing && ahead.from === position ? position + ahead.seconds : position
}

export function KaraokeLine({ trackId, words, offset, lineEnd }: { trackId: string; words: LyricWord[]; offset: number; lineEnd: number }) {
  const position = useSmoothPosition(trackId)
  const progress = wordProgress(words, position * 1000 - offset, lineEnd)
  return <>{words.map((w, i) => <span key={i} className="nz-word" data-state={progress[i] >= 1 ? 'sung' : progress[i] > 0 ? 'singing' : undefined} style={{ '--word-p': `${(progress[i] * 100).toFixed(1)}%` } as CSSProperties}>{w.text}</span>)}</>
}
