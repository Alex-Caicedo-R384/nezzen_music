import { Music2 } from 'lucide-react'
import { useState } from 'react'
import { artworkUrl } from '../../lib/api'
import type { Track } from '../../types/api'
import { cn } from '../../lib/utils'

/** Miniatura genérica: no representa una portada real. El tono deriva del álbum (o
 *  del título) solo para que las filas del mismo álbum se vean agrupadas. */
function hue(seed: string): number {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return h % 360
}

export function ArtworkPlaceholder({ seed, size = 36, className }: { seed: string; size?: number; className?: string }) {
  const h = hue(seed || '·')
  return (
    <div
      role="img"
      aria-label="Sin portada"
      className={cn('grid shrink-0 place-items-center overflow-hidden rounded-lg text-white/60 ring-1 ring-inset ring-white/10', className)}
      style={{
        width: size,
        height: size,
        background: `radial-gradient(120% 90% at 20% 10%, oklch(0.5 0.08 ${h} / 0.9) 0%, transparent 60%), linear-gradient(135deg, oklch(0.36 0.07 ${h}) 0%, oklch(0.22 0.04 ${(h + 50) % 360}) 100%)`,
      }}
    >
      <Music2 size={Math.round(size * 0.42)} strokeWidth={1.75} />
    </div>
  )
}

/** Portada real si existe (carga diferida: solo las filas visibles la piden, gracias a la
 *  virtualización y a ``loading="lazy"``); si no, la miniatura genérica. */
export function TrackArtwork({ track, size = 36, variant = 'thumb', className }: { track: Pick<Track, 'id' | 'artwork_hash' | 'album' | 'title'>; size?: number; variant?: 'thumb' | 'large' | 'xl'; className?: string }) {
  const url = artworkUrl(track, variant)
  const [failed, setFailed] = useState<string | null>(null)
  if (!url || failed === url) return <ArtworkPlaceholder seed={track.album ?? track.title} size={size} className={className} />
  return (
    <img
      src={url}
      alt={`Portada${track.album ? ` de ${track.album}` : ''}`}
      loading="lazy"
      decoding="async"
      width={size}
      height={size}
      onError={() => setFailed(url)}
      ref={(el) => {
        if (el?.complete && el.naturalWidth) el.dataset.loaded = 'true' // ya en caché: sin fundido
      }}
      onLoad={(e) => {
        e.currentTarget.dataset.loaded = 'true'
      }}
      className={cn('nz-img-fade shrink-0 rounded-lg bg-hover object-cover ring-1 ring-inset ring-white/10', className)}
      style={{ width: size, height: size }}
    />
  )
}
