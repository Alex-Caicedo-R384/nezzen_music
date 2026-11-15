import * as D from '@radix-ui/react-dialog'
import { useLoadingVisible } from './useLoadingVisible'
import { ChevronDown, Clapperboard, Disc3, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, SlidersHorizontal, X, Loader2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useId, useRef, useState } from 'react'
import { useMotionPolicy } from '../../components/motion/useMotionPolicy'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { presence } from '../../lib/motion'
import { CoverSwap, TextSwap } from '../../components/motion/SongSwap'
import { IconSwap } from '../../components/motion/IconSwap'
import { Progress, SpeedMenu, Volume } from '../../components/layout/PlayerBar'
import { cn } from '../../lib/utils'
import { artworkUrl } from '../../lib/api'
import { useSession } from '../auth/useSession'
import { useCinemaStore } from '../cinema/cinemaStore'
import { resolveEffects, useEffectsEnvironment } from '../cinema/effects'
import { useCinemaSettings } from '../cinema/useCinemaSettings'
import { TrackArtwork } from '../library/Artwork'
import { LyricsPanel } from '../lyrics/LyricsContent'
import { useSettingsStore } from '../settings/useSettingsStore'
import { usePlayerStore } from './playerStore'
import { useTrackMeta } from './queueMeta'
import { useUiStore } from './uiStore'
import './expanded.css'

/** Vista ampliada del reproductor existente: solo consume estado y acciones del mismo
 *  store (cola, volumen, velocidad, aleatorio y repetición no se duplican). El AudioEngine
 *  sigue en el shell y no se desmonta al abrir ni cerrar esta vista. */
export function ExpandedPlayer() {
  const open = useUiStore((s) => s.expandedPlayer)
  const setOpen = useUiStore((s) => s.setExpandedPlayer)
  // Sin Dialog.Trigger, Radix no sabe a dónde devolver el foco: se recuerda al abrir (como Cine).
  const previousFocus = useRef<HTMLElement | null>(null)
  const policy = useMotionPolicy()
  const sheet = useMediaQuery('(max-width: 767px)')
  // Móvil: hoja que sube; escritorio/tableta: escala breve desde el centro. La salida es más
  // corta que la entrada y el panel deja de recibir eventos en cuanto se cierra.
  const panel = presence(policy, sheet ? 'sheet' : 'panel', sheet ? 'y' : 'scale')
  const fade = presence({ ...policy, distance: 0 }, 'panel')
  return <D.Root open={open} onOpenChange={setOpen}>
    <AnimatePresence>
      {open && <D.Portal forceMount key="expanded">
        <D.Overlay asChild forceMount><motion.div className="nz-expanded-scrim" {...fade} /></D.Overlay>
        <D.Content asChild forceMount aria-describedby="nz-expanded-desc"
          onOpenAutoFocus={() => { previousFocus.current = document.activeElement as HTMLElement | null }}
          onCloseAutoFocus={(e) => { if (previousFocus.current?.isConnected) { e.preventDefault(); previousFocus.current.focus() } }}>
          <motion.div className="nz-expanded" {...panel}>
            <D.Title className="sr-only">Reproductor expandido</D.Title>
            <D.Description id="nz-expanded-desc" className="sr-only">Canción actual, controles de reproducción y letras</D.Description>
            <ExpandedContent />
          </motion.div>
        </D.Content>
      </D.Portal>}
    </AnimatePresence>
  </D.Root>
}

function ExpandedContent() {
  const entry = usePlayerStore((s) => s.current())
  const track = useTrackMeta(entry?.id)
  const source = usePlayerStore((s) => s.source)
  const theme = useSettingsStore((s) => s.theme)
  const accountId = useSession().data?.account?.id ?? ''
  const { settings } = useCinemaSettings(accountId)
  const env = useEffectsEnvironment()
  const effects = resolveEffects({ quality: settings.quality, intensity: settings.intensity, reducedMotion: settings.reducedMotion || env.systemReduced, lowEnd: env.lowEnd, finePointer: env.finePointer })
  // Fondo con la portada desenfocada (filter estático, sin backdrop-filter); en calidad baja
  // o alto contraste queda solo el velo.
  const thumb = track && effects.backdrop && theme !== 'contrast' ? artworkUrl(track, 'thumb') : null
  return <div className="nz-expanded-scene">
    {thumb && <img key={thumb} className="nz-expanded-backdrop" src={thumb} alt="" aria-hidden onError={(e) => { e.currentTarget.hidden = true }} />}
    <div className="nz-expanded-veil" aria-hidden />
    <header className="nz-expanded-header">
      <p className="nz-expanded-eyebrow">Reproduciendo{source?.label ? <span> · {source.label}</span> : null}</p>
      <D.Close className="nz-ctl size-9" aria-label="Cerrar reproductor expandido" title="Cerrar (Esc)"><ChevronDown size={20} className="max-md:block md:hidden" /><X size={18} className="max-md:hidden" /></D.Close>
    </header>
    <div className="nz-expanded-body nz-scroll">
      <section className="nz-expanded-stage" aria-label="Canción actual">
        <div className="nz-expanded-art">
          <CoverSwap id={entry?.uid ?? 'none'} version={track?.artwork_hash ?? (track ? 'placeholder' : 'empty')}>
            {track
              ? <TrackArtwork track={track} variant="xl" size={360} className="nz-expanded-cover" />
              : <div className="nz-expanded-cover nz-expanded-cover-empty" role="img" aria-label="Sin portada"><Disc3 size={64} strokeWidth={0.8} /></div>}
          </CoverSwap>
        </div>
        <div className="nz-expanded-meta">
          <TextSwap as="h2" id={`t:${entry?.uid}`}>{track?.title ?? (entry ? 'Cargando…' : 'Nada en reproducción')}</TextSwap>
          <TextSwap id={`a:${entry?.uid}`} delay={0.06}>{track?.artist ?? 'Artista desconocido'}{track?.album && <span> · {track.album}</span>}</TextSwap>
        </div>
        <div className="nz-expanded-progress"><Progress variant="standard" /></div>
        <ExpandedControls />
      </section>
      <section className="nz-expanded-lyrics" aria-label="Letras">
        <LyricsPanel expanded />
      </section>
    </div>
  </div>
}

/** Transporte agrupado: principales siempre visibles; secundarios en una fila (escritorio)
 *  o en un panel desplegable accesible (móvil). Todo usa las acciones del store. */
function ExpandedControls() {
  const has = usePlayerStore((s) => !!s.currentUid)
  const hasQueue = usePlayerStore((s) => s.queue.length > 0)
  const wantsPlay = usePlayerStore((s) => s.wantsPlay)
  const loading = useLoadingVisible()
  const shuffle = usePlayerStore((s) => s.shuffle)
  const repeat = usePlayerStore((s) => s.repeat)
  const { prev, next, togglePlay, toggleShuffle, cycleRepeat } = usePlayerStore.getState()
  const [more, setMore] = useState(false)
  const moreId = useId()
  const openCinema = () => { useUiStore.getState().setExpandedPlayer(false); useCinemaStore.getState().setOpen(true) }
  return <div className="nz-expanded-controls">
    <div className="nz-dock nz-rim nz-expanded-dock" role="group" aria-label="Reproducción">
      <button className={cn('nz-ctl size-10', shuffle && 'text-accent')} onClick={toggleShuffle} aria-label="Aleatorio" aria-pressed={shuffle} title="Aleatorio (S)"><Shuffle size={18} /></button>
      <button className="nz-ctl size-11" onClick={prev} disabled={!hasQueue} aria-label="Anterior" title="Anterior (Mayús+←)"><SkipBack size={22} /></button>
      <button className="nz-ctl-primary size-14" onClick={togglePlay} disabled={!hasQueue} aria-label={wantsPlay ? 'Pausar' : 'Reproducir'} title="Reproducir/Pausar (Espacio)">
        <IconSwap state={loading ? 'loading' : wantsPlay ? 'pause' : 'play'}>{loading ? <Loader2 size={22} className="animate-spin" /> : wantsPlay ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" className="translate-x-px" />}</IconSwap>
      </button>
      <button className="nz-ctl size-11" onClick={() => next()} disabled={!hasQueue} aria-label="Siguiente" title="Siguiente (Mayús+→)"><SkipForward size={22} /></button>
      <button className={cn('nz-ctl size-10', repeat !== 'off' && 'text-accent')} onClick={cycleRepeat} aria-label={repeat === 'one' ? 'Repetir canción' : repeat === 'all' ? 'Repetir cola' : 'Repetición desactivada'} aria-pressed={repeat !== 'off'} title="Repetición (R)"><IconSwap state={repeat}>{repeat === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}</IconSwap></button>
    </div>
    <button className="nz-ctl nz-expanded-more-toggle h-9 gap-1.5 px-3 text-[12px]" aria-expanded={more} aria-controls={moreId} onClick={() => setMore(!more)}>
      <SlidersHorizontal size={15} /> Más controles
    </button>
    <div id={moreId} className="nz-expanded-secondary" data-open={more || undefined} role="group" aria-label="Volumen, velocidad y vistas">
      <Volume />
      <SpeedMenu />
      <button className="nz-ctl size-9" disabled={!has} onClick={openCinema} aria-label="Abrir modo cine" title="Modo cine (Ctrl+Mayús+F)"><Clapperboard size={17} /></button>
    </div>
  </div>
}
