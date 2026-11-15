import { AlertTriangle, Clapperboard, Gauge, ListMusic, Loader2, Maximize2, Mic2, Music, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Square, Volume1, Volume2, VolumeX } from 'lucide-react'
import { useLoadingVisible } from '../../features/player/useLoadingVisible'
import { useCinemaStore } from '../../features/cinema/cinemaStore'
import { usePrioritize } from '../../features/enrichment/useAutoEnrichment'
import { TrackArtwork } from '../../features/library/Artwork'
import { useAmbientColor } from '../../features/library/ambient'
import { artworkUrl } from '../../lib/api'
import { useLibraryStore } from '../../features/library/libraryStore'
import { fmtTime } from '../../features/player/media'
import { MAX_SPEED, MIN_SPEED, SPEEDS, usePlayerStore } from '../../features/player/playerStore'
import { isNarrow, useIsNarrow, useUiStore } from '../../features/player/uiStore'
import { useTrackMeta } from '../../features/player/queueMeta'
import { useSettingsStore } from '../../features/settings/useSettingsStore'
import { cn } from '../../lib/utils'
import { CoverSwap, TextSwap } from '../motion/SongSwap'
import { WaveSeekBar } from '../ui/WaveSeekBar'
import { VolumeSlider } from '../ui/VolumeSlider'
import type { SeekVariant } from '../ui/waveGeometry'
import { IconSwap } from '../motion/IconSwap'
import { motion } from 'motion/react'
import { useMotionPolicy } from '../motion/useMotionPolicy'
import { hoverLift } from '../../lib/motion'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu'

// Controles compartidos (index.css · .nz-ctl): mismos estados en barra, expandido y Cine.
const ctl = 'nz-ctl size-8'

const rateLabel = (r: number) => `${r.toLocaleString('es', { minimumFractionDigits: r % 1 ? 1 : 1, maximumFractionDigits: 2 })}×`

export function Progress({ variant = 'compact' }: { variant?: SeekVariant }) {
  const position = usePlayerStore((s) => s.position)
  const duration = usePlayerStore((s) => s.duration)
  const buffered = usePlayerStore((s) => s.buffered)
  const has = usePlayerStore((s) => !!s.currentUid)
  const seek = usePlayerStore((s) => s.seek)
  const playing = usePlayerStore((s) => s.status === 'playing')
  const buffering = useLoadingVisible()
  const uid = usePlayerStore((s) => s.currentUid)
  const rate = usePlayerStore((s) => s.speedFor(s.current()?.id))
  return (
    <div className="flex w-full items-center gap-2 text-caption tabular-nums text-muted">
      <span className="w-10 text-right">{fmtTime(position)}</span>
      <WaveSeekBar variant={variant} rate={rate} value={position} max={duration} buffer={buffered} playing={playing} buffering={buffering} disabled={!has || !duration} onSeek={seek} trackKey={uid ?? undefined} />
      <span className="w-10">{fmtTime(duration)}</span>
    </div>
  )
}

export function Volume() {
  const volume = usePlayerStore((s) => s.volume)
  const muted = usePlayerStore((s) => s.muted)
  const { setVolume, toggleMute } = usePlayerStore.getState()
  const Icon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2
  const v = muted ? 0 : volume
  return (
    <div className="flex items-center gap-1">
      <button className={ctl} onClick={toggleMute} aria-label={muted ? 'Activar sonido' : 'Silenciar'} aria-pressed={muted} title="Silenciar (M)">
        <IconSwap state={muted || volume === 0 ? 'mute' : volume < 0.5 ? 'low' : 'high'}><Icon size={16} /></IconSwap>
      </button>
      <VolumeSlider className="w-28" value={v} onChange={setVolume} />
    </div>
  )
}

export function SpeedMenu() {
  const current = usePlayerStore((s) => s.current())
  const trackSpeed = usePlayerStore((s) => (current ? s.speeds[current.id] : undefined))
  const defaultSpeed = usePlayerStore((s) => s.defaultSpeed)
  const { setTrackSpeed, resetTrackSpeed, setDefaultSpeed } = usePlayerStore.getState()
  const effective = trackSpeed ?? defaultSpeed
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn('flex h-8 min-w-12 items-center justify-center gap-1 rounded-full px-2 text-label tabular-nums text-muted transition-colors duration-[var(--motion-feedback)] hover:bg-hover hover:text-fg active:bg-chip-strong data-[state=open]:bg-hover', effective !== 1 && 'text-accent')}
        aria-label={`Velocidad: ${rateLabel(effective)}`}
        title="Velocidad de reproducción"
      >
        <Gauge size={14} /> {rateLabel(effective)}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-60">
        <DropdownMenuLabel>{current ? 'Esta canción (se recuerda)' : 'Selecciona una canción'}</DropdownMenuLabel>
        <div className="grid grid-cols-3 gap-1 px-1.5 pb-1.5" role="group" aria-label="Velocidad de esta canción">
          {SPEEDS.map((r) => (
            <button
              key={r}
              disabled={!current}
              onClick={() => current && setTrackSpeed(current.id, r)}
              aria-pressed={trackSpeed === r}
              className={cn('rounded-lg px-2 py-1 text-[12px] tabular-nums hover:bg-hover disabled:opacity-40', trackSpeed === r && 'bg-accent text-accent-fg hover:bg-accent')}
            >
              {rateLabel(r)}
            </button>
          ))}
        </div>
        <DropdownMenuItem disabled={!current || trackSpeed === undefined} onSelect={() => current && resetTrackSpeed(current.id)}>
          Usar la predeterminada ({rateLabel(defaultSpeed)})
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!current || effective === 1} onSelect={() => current && setTrackSpeed(current.id, 1)}>
          Restaurar 1,0× en esta canción
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Predeterminada para todas</DropdownMenuLabel>
        <div className="flex items-center gap-2 px-2.5 pb-2 text-[12px]">
          <input
            type="range"
            className="nz-range flex-1"
            min={MIN_SPEED}
            max={MAX_SPEED}
            step={0.05}
            value={defaultSpeed}
            onChange={(e) => setDefaultSpeed(Number(e.target.value))}
            aria-label="Velocidad predeterminada"
            style={{ '--fill': `${((defaultSpeed - MIN_SPEED) / (MAX_SPEED - MIN_SPEED)) * 100}%`, '--buffer': '0%' } as React.CSSProperties}
          />
          <span className="w-10 text-right tabular-nums">{rateLabel(defaultSpeed)}</span>
        </div>
        <p className="px-2.5 pb-1.5 text-[11px] text-faint">El tono se conserva al cambiar la velocidad.</p>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function PlayerBar() {
  const entry = usePlayerStore((s) => s.current())
  // La canción que suena y la siguiente pasan delante en la cola de metadatos; el backend
  // ignora las que ya están enriquecidas, así que no hace falta conocer su estado aquí.
  const nextId = usePlayerStore((s) => { const uid = s.upcoming()[0]; return s.queue.find((q) => q.uid === uid)?.id })
  usePrioritize([entry?.id, nextId].filter((id): id is string => !!id), { delay: 0 })
  const current = useTrackMeta(entry?.id)
  // El ambiente de toda la app sigue a la canción que suena (prioridad sobre la selección).
  useAmbientColor(current ? artworkUrl(current, 'thumb') : null, 2)
  const wantsPlay = usePlayerStore((s) => s.wantsPlay)
  const error = usePlayerStore((s) => s.error)
  const repeat = usePlayerStore((s) => s.repeat)
  const shuffle = usePlayerStore((s) => s.shuffle)
  const hasQueue = usePlayerStore((s) => s.queue.length > 0)
  const { togglePlay, next, prev, stop, cycleRepeat, toggleShuffle } = usePlayerStore.getState()
  const focusTrack = useLibraryStore((s) => s.focusTrack)
  const { rightTab, setRightTab, setQueueDrawer, setDetailsDrawer, setLyricsDrawer, setExpandedPlayer } = useUiStore()
  const rightPanelOpen = useSettingsStore((s) => s.rightPanelOpen)
  const toggleRightPanel = useSettingsStore((s) => s.toggleRightPanel)
  const narrow = useIsNarrow()
  const lift = hoverLift(useMotionPolicy())
  const loading = useLoadingVisible()
  const queueOpen = rightPanelOpen && rightTab === 'queue'
  const lyricsOpen = rightPanelOpen && rightTab === 'lyrics'

  const openLyrics = () => {
    if (isNarrow()) return setLyricsDrawer(true)
    if (!rightPanelOpen) toggleRightPanel()
    setRightTab('lyrics')
  }

  const openQueue = () => {
    if (isNarrow()) return setQueueDrawer(true)
    if (!rightPanelOpen) toggleRightPanel()
    setRightTab(queueOpen ? 'details' : 'queue')
  }
  const openCurrent = () => {
    if (!entry) return
    focusTrack(entry.id)
    if (isNarrow()) setDetailsDrawer(true)
    else {
      if (!rightPanelOpen) toggleRightPanel()
      setRightTab('details')
    }
  }

  return (
    <footer
      aria-label="Reproductor"
      className="nz-float nz-rim nz-player relative grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-panel px-3 py-2 lg:h-[80px] lg:grid-cols-[minmax(0,1fr)_minmax(320px,560px)_minmax(0,1fr)] lg:gap-x-4 lg:px-4 lg:py-0"
    >
      {/* Canción actual */}
      <div className="flex min-w-0 items-center gap-3">
        <button className="relative shrink-0 rounded-xl disabled:cursor-default" onClick={openCurrent} disabled={!entry} aria-label={current ? `Ver detalles de ${current.title}` : 'Sin canción'}>
          <motion.span className="block" whileHover={entry ? lift : undefined}>
          <CoverSwap id={entry?.uid ?? 'none'} version={current?.artwork_hash ?? (current ? 'placeholder' : 'empty')} className="size-[52px]">
            {current ? (
              <TrackArtwork track={current} size={52} className="nz-art-frame rounded-xl" />
            ) : (
              <span className="grid size-[52px] place-items-center rounded-xl border border-line bg-hover text-faint"><Music size={20} strokeWidth={1.6} /></span>
            )}
          </CoverSwap>
          </motion.span>
        </button>
        <div className="min-w-0" aria-live="polite">
          <TextSwap id={`t:${entry?.uid ?? 'none'}:${current ? 1 : 0}`} className={cn('truncate font-medium tracking-[-0.01em]', !entry && 'text-muted')}>{entry ? (current?.title ?? 'Cargando…') : 'Nada en reproducción'}</TextSwap>
          {error ? (
            <p className="flex items-center gap-1 truncate text-[12px] text-red-400" role="alert" title={error}><AlertTriangle size={12} className="shrink-0" /> {error}</p>
          ) : (
            <TextSwap id={`a:${entry?.uid ?? 'none'}:${current ? 1 : 0}`} delay={0.06} className="truncate text-label text-muted">{entry ? (current?.artist ?? (current ? 'Artista desconocido' : ' ')) : hasQueue ? 'Pulsa reproducir para empezar la cola' : 'Haz doble clic en una canción para escucharla'}</TextSwap>
          )}
        </div>
      </div>

      {/* Controles */}
      <div className="flex flex-col items-center gap-0.5 lg:gap-1">
        <div className="flex items-center gap-1 sm:gap-1.5">
          <button className={cn(ctl, 'max-sm:hidden', shuffle && 'text-accent')} onClick={toggleShuffle} aria-label="Aleatorio" aria-pressed={shuffle} title="Aleatorio (S)">
            <Shuffle size={15} />
          </button>
          <button className={ctl} onClick={prev} disabled={!hasQueue} aria-label="Anterior" title="Anterior (Mayús+←)">
            <SkipBack size={17} />
          </button>
          <button
            className={cn('nz-ctl-primary size-10', wantsPlay && !loading && 'glow-playing')}
            onClick={togglePlay}
            disabled={!hasQueue}
            aria-label={wantsPlay ? 'Pausar' : 'Reproducir'}
            title="Reproducir/Pausar (Espacio)"
          >
            <IconSwap state={loading ? 'loading' : wantsPlay ? 'pause' : 'play'}>{loading ? <Loader2 size={17} className="animate-spin" /> : wantsPlay ? <Pause size={17} /> : <Play size={17} className="translate-x-px" />}</IconSwap>
          </button>
          <button className={ctl} onClick={() => next()} disabled={!hasQueue} aria-label="Siguiente" title="Siguiente (Mayús+→)">
            <SkipForward size={17} />
          </button>
          <button className={cn(ctl, 'max-sm:hidden', repeat !== 'off' && 'text-accent')} onClick={cycleRepeat} aria-label={repeat === 'one' ? 'Repetir canción' : repeat === 'all' ? 'Repetir cola' : 'Repetición desactivada'} aria-pressed={repeat !== 'off'} title="Repetición (R)">
            <IconSwap state={repeat}>{repeat === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}</IconSwap>
          </button>
        </div>
        {!narrow && (
          <div className="w-full">
            <Progress />
          </div>
        )}
      </div>

      {/* Extras */}
      {!narrow && (
      <div className="flex items-center justify-end gap-0.5">
        <button className={ctl} onClick={stop} disabled={!entry} aria-label="Detener" title="Detener">
          <Square size={14} />
        </button>
        <SpeedMenu />
        <button className={cn(ctl, lyricsOpen && 'text-accent')} onClick={openLyrics} aria-label="Letras" aria-pressed={lyricsOpen} title="Letras de la canción"><Mic2 size={16} /></button>
        <button className={ctl} disabled={!entry} onClick={() => setExpandedPlayer(true)} aria-label="Expandir reproductor" title="Expandir reproductor"><Maximize2 size={16} /></button>
        <button className={ctl} disabled={!entry} onClick={() => useCinemaStore.getState().setOpen(true)} aria-label="Abrir modo cine" title="Modo cine"><Clapperboard size={17} /></button>
        <button className={cn(ctl, queueOpen && 'text-accent')} onClick={openQueue} aria-label="Cola" aria-pressed={queueOpen} title="Cola de reproducción">
          <ListMusic size={16} />
        </button>
        <Volume />
      </div>
      )}

      {/* Móvil y tableta: progreso a lo ancho y acceso a la cola y la velocidad */}
      {narrow && (
        <>
        {/* Progreso a todo el ancho (la onda necesita recorrido); acciones en su propia fila. */}
        <div className="col-span-2 min-w-0"><Progress /></div>
        <div className="col-span-2 -mt-1 flex items-center justify-between gap-1">
          <SpeedMenu />
          <button className={ctl} onClick={openLyrics} aria-label="Letras" title="Letras de la canción"><Mic2 size={16} /></button>
          <button className={ctl} disabled={!entry} onClick={() => setExpandedPlayer(true)} aria-label="Expandir reproductor" title="Expandir reproductor"><Maximize2 size={16} /></button>
          <button className={ctl} disabled={!entry} onClick={() => useCinemaStore.getState().setOpen(true)} aria-label="Abrir modo cine" title="Modo cine"><Clapperboard size={17} /></button>
          <button className={ctl} onClick={openQueue} aria-label="Cola" title="Cola de reproducción">
            <ListMusic size={16} />
          </button>
        </div>
        </>
      )}
    </footer>
  )
}
