import { Play } from 'lucide-react'
import { useState } from 'react'
import { cn } from '../../lib/utils'
import type { Track } from '../../types/api'
import { useSettingsStore } from '../settings/useSettingsStore'
import { TrackArtwork } from './Artwork'
import { usePlayerStore } from '../player/playerStore'
import { Equalizer } from '../player/QueuePanel'

const ART_SIZE = { compact: 30, normal: 38, comfortable: 48 } as const

/** Portada con ▶ superpuesto (hover/foco): un clic reproduce como el doble clic. */
export function ArtworkCell({ track, onPlay }: { track: Track; onPlay?: (t: Track) => void }) {
  const density = useSettingsStore((s) => s.density)
  return <span className="relative inline-block rounded-lg">
    <TrackArtwork track={track} size={ART_SIZE[density]} />
    {onPlay && <button className="nz-row-play rounded-lg" disabled={track.availability !== 'available'} aria-label={`Reproducir ${track.title}`} title="Reproducir"
      onClick={(e) => { e.stopPropagation(); onPlay(track) }} onDoubleClick={(e) => e.stopPropagation()}><Play size={14} fill="currentColor" /></button>}
  </span>
}

/** El fundido solo se aplica cuando el título cambia con la fila montada (nombre de
 *  archivo → título real), no al montar filas durante el desplazamiento. */
export function TitleText({ track: t }: { track: Track }) {
  const [prev, setPrev] = useState(t.title)
  const [changed, setChanged] = useState(false)
  if (prev !== t.title) {
    setPrev(t.title)
    setChanged(true)
  }
  const isCurrent = usePlayerStore((s) => s.current()?.id === t.id)
  const playing = usePlayerStore((s) => isCurrent && s.status === 'playing')
  return (
    <p key={t.title} className={cn('flex min-w-0 items-center gap-2 font-medium tracking-[-0.005em] text-fg', changed && 'nz-fade-in', t.availability !== 'available' && 'text-muted', isCurrent && 'text-accent')} title={t.filename}>
      {isCurrent && (
        <span className="shrink-0" role="img" aria-label={playing ? 'Reproduciendo' : 'Canción actual'}>
          <Equalizer paused={!playing} />
        </span>
      )}
      <span className="truncate">{t.title}</span>
    </p>
  )
}
