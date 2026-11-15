import * as Dialog from '@radix-ui/react-dialog'
import { useLoadingVisible } from '../player/useLoadingVisible'
import { AudioLines, Check, Disc3, Loader2, Maximize, Minimize, Pause, Play, Repeat, Repeat1, Settings2, Shuffle, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useSession } from '../auth/useSession'
import { TrackArtwork } from '../library/Artwork'
import { nearestHue, useArtworkAmbient } from '../library/ambient'
import { LyricsContent } from '../lyrics/LyricsContent'
import { fmtTime } from '../player/media'
import { SPEEDS, usePlayerStore } from '../player/playerStore'
import { useTrackMeta } from '../player/queueMeta'
import { artworkUrl } from '../../lib/api'
import { cn } from '../../lib/utils'
import { WaveSeekBar } from '../../components/ui/WaveSeekBar'
import { VolumeSlider } from '../../components/ui/VolumeSlider'
import { useCinemaStore } from './cinemaStore'
import { useCinemaSettings, type CinemaSettings } from './useCinemaSettings'
import { useCinemaIdle } from './useCinemaIdle'
import { disableAudioAnalysis, enableAudioAnalysis } from './audioAnalysis'
import { AudioVisualizer } from './AudioVisualizer'
import { claimAnalysis, subscribeEnergy } from './audioFrames'
import { resolveEffects, TILT_MAX_DEG, useEffectsEnvironment } from './effects'
import { AnimatePresence, motion } from 'motion/react'
import { useMotionPolicy } from '../../components/motion/useMotionPolicy'
import { EASE, indicator, presence, stagger, staggerItem } from '../../lib/motion'
import { CinemaUpNext } from './CinemaUpNext'
import { CinemaParticles } from './CinemaParticles'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import './cinema.css'

export default function Cinema() {
  const open = useCinemaStore((s) => s.open)
  const setOpen = useCinemaStore((s) => s.setOpen)
  const accountId = useSession().data!.account!.id
  const preferences = useCinemaSettings(accountId)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const previousFocus = useRef<HTMLElement | null>(null)
  const root = useRef<HTMLDivElement>(null)
  // Transición modo normal ↔ Cine: entrada con fundido y leve acercamiento; salida más corta.
  // El cierre lógico (Escape, foco, audio) es inmediato; la escena saliente no recibe eventos.
  const policy = useMotionPolicy()
  const setCovering = useCinemaStore((s) => s.setCovering)
  useEffect(() => { if (open && policy.instant) setCovering(true) }, [open, policy.instant, setCovering])
  const enter = policy.instant ? { initial: false as const, transition: { duration: 0 } } : { initial: { opacity: 0, scale: policy.lite ? 1 : 1.035 }, transition: { duration: 0.5, ease: EASE.cinema } }
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <AnimatePresence>
    {open && <Dialog.Portal forceMount key="cinema">
      <Dialog.Content asChild forceMount data-cinema-root tabIndex={-1}
        onOpenAutoFocus={(e) => { e.preventDefault(); previousFocus.current = document.activeElement as HTMLElement; root.current?.focus() }}
        onCloseAutoFocus={(e) => { e.preventDefault(); previousFocus.current?.focus() }}
        onEscapeKeyDown={(e) => {
          if (settingsOpen) { e.preventDefault(); setSettingsOpen(false) }
          else if (document.fullscreenElement === root.current) { e.preventDefault(); void document.exitFullscreen().catch(() => {}) }
        }}>
        <motion.div ref={root} className="cinema" initial={enter.initial} animate={{ opacity: 1, scale: 1 }}
          exit={policy.instant ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: policy.lite ? 1 : 1.02, transition: { duration: 0.34, ease: EASE.inOut } }}
          transition={enter.transition} onAnimationComplete={() => { if (useCinemaStore.getState().open) setCovering(true) }}>
          <Dialog.Title className="sr-only">Modo cine</Dialog.Title>
          <Dialog.Description className="sr-only">Portada y letras de la canción actual. Escape para volver a la biblioteca.</Dialog.Description>
          <CinemaScene root={root} accountId={accountId} preferences={preferences} settingsOpen={settingsOpen} setSettingsOpen={setSettingsOpen} />
        </motion.div>
      </Dialog.Content>
    </Dialog.Portal>}
    </AnimatePresence>
  </Dialog.Root>
}

function CinemaScene({ root, accountId, preferences, settingsOpen, setSettingsOpen }: { root: React.RefObject<HTMLDivElement | null>; accountId: string; preferences: ReturnType<typeof useCinemaSettings>; settingsOpen: boolean; setSettingsOpen: (open: boolean) => void }) {
  const mode = useCinemaStore((s) => s.mode)
  const { setMode, setOpen } = useCinemaStore.getState()
  const entry = usePlayerStore((s) => s.current())
  const track = useTrackMeta(entry?.id)
  const error = usePlayerStore((s) => s.error)
  const { settings, update, ready, error: preferenceError } = preferences
  const [fullscreen, setFullscreen] = useState(false)
  const [fullscreenError, setFullscreenError] = useState<string | null>(null)
  const [analysis, setAnalysis] = useState(false)
  const [visualizerMessage, setVisualizerMessage] = useState<string | null>(null)
  const [enabling, setEnabling] = useState(false)
  const [lyricsVisited, setLyricsVisited] = useState(mode === 'lyrics')
  const mounted = useRef(true)
  const modeChosen = useRef(false)
  const scene = useRef<HTMLDivElement>(null)
  const env = useEffectsEnvironment()
  const reduced = settings.reducedMotion || env.systemReduced
  // Automática: si el equipo no mantiene el ritmo, se degrada a calidad baja en esta sesión.
  const [degraded, setDegraded] = useState(false)
  const effects = resolveEffects({ quality: settings.quality, intensity: settings.intensity, reducedMotion: reduced, lowEnd: env.lowEnd, finePointer: env.finePointer, degraded })
  const playing = usePlayerStore((s) => s.wantsPlay && s.status !== 'loading')
  // Pausa real (el usuario pausó): no al cargar, al buscar ni al cambiar de canción.
  const paused = usePlayerStore((s) => !!s.currentUid && !s.wantsPlay)
  const visualizer = settings.visualizer && analysis
  const reacting = effects.react && analysis && playing
  // El modo inicial llega con las preferencias; nunca pisa una elección ya hecha.
  useEffect(() => {
    if (!ready || modeChosen.current) return
    modeChosen.current = true
    setMode(settings.initialMode)
  }, [ready, settings.initialMode, setMode])
  const chrome = useCinemaIdle(root, settings.idleSeconds, !settingsOpen && !error && !fullscreenError)
  const thumb = track ? artworkUrl(track, 'thumb') : null
  const fresh = useArtworkAmbient(thumb)
  // Mientras se analiza la portada nueva se conserva la anterior: la transición va directa
  // de un color al otro (antes pasaba un instante por el morado por defecto).
  const [lastPalette, setLastPalette] = useState<typeof fresh>(null)
  if (fresh && fresh !== lastPalette) setLastPalette(fresh)
  const palette = thumb ? (fresh ?? lastPalette) : null
  const gray = !!palette && palette.hue === null
  // Tono por el camino corto del círculo respecto al mostrado (sin cruzar colores ajenos).
  const targetHue = palette?.hue ?? lastPalette?.hue ?? 265
  const [shownHue, setShownHue] = useState(targetHue)
  const unwrapped = nearestHue(shownHue, targetHue)
  if (unwrapped !== shownHue) setShownHue(unwrapped)
  // Sin segundo color real: un vecino cercano (+18°), para no introducir un color ajeno.
  const hue2 = palette?.hue2 != null ? nearestHue(unwrapped, palette.hue2) : unwrapped + 18
  useEffect(() => {
    mounted.current = true
    const change = () => setFullscreen(document.fullscreenElement === root.current)
    document.addEventListener('fullscreenchange', change)
    const element = root.current
    return () => {
      mounted.current = false
      document.removeEventListener('fullscreenchange', change)
      if (document.fullscreenElement === element) void document.exitFullscreen().catch(() => {})
    }
  }, [root])
  const toggleFullscreen = async () => {
    setFullscreenError(null)
    try {
      if (document.fullscreenElement === root.current) await document.exitFullscreen()
      else if (root.current?.requestFullscreen) await root.current.requestFullscreen()
      else setFullscreenError('Este navegador no ofrece pantalla completa. Puedes seguir usando el modo cine aquí.')
    } catch { setFullscreenError('No se pudo activar la pantalla completa. Puedes seguir usando el modo cine aquí.') }
  }
  /** Conecta la derivación de análisis (idempotente). ``forVisualizer`` muestra avisos. */
  const startAnalysis = async (forVisualizer: boolean) => {
    if (forVisualizer) setVisualizerMessage(null)
    if (reduced) {
      if (forVisualizer) setVisualizerMessage('El visualizador respeta el movimiento reducido.')
      return false
    }
    if (forVisualizer) setEnabling(true)
    const enabled = await enableAudioAnalysis()
    if (!mounted.current) { disableAudioAnalysis(); return false }
    setEnabling(false)
    setAnalysis(enabled)
    if (!enabled && forVisualizer) setVisualizerMessage('El visualizador no está disponible en este navegador. La reproducción continúa.')
    return enabled
  }
  // Visualizador guardado o reacción ambiental: se conecta al abrir (el clic de apertura es
  // el gesto de usuario) y cada vez que una preferencia lo vuelve a necesitar.
  const wantsAnalysis = ready && (settings.visualizer || effects.react)
  const startRef = useRef(startAnalysis)
  useEffect(() => { startRef.current = startAnalysis })
  useEffect(() => {
    if (wantsAnalysis) void startRef.current(settings.visualizer)
  }, [wantsAnalysis, settings.visualizer])
  // Reacción ambiental: un consumidor más del bucle compartido, solo mientras suena.
  useEffect(() => {
    const target = scene.current
    if (!reacting || !target) return
    const release = claimAnalysis()
    const stop = subscribeEnergy(target, { fps: effects.reactFps, onSlow: settings.quality === 'auto' ? () => setDegraded(true) : undefined })
    return () => { stop(); release() }
  }, [reacting, effects.reactFps, settings.quality])
  const toggleVisualizer = async () => {
    if (visualizer) { update({ visualizer: false }); return }
    if (await startAnalysis(true)) update({ visualizer: true })
  }
  // Misma política que el resto de la interfaz (movimiento reducido de sistema o cuenta,
  // intensidad «Desactivada», calidad baja): indicador de modo y panel de ajustes.
  const policy = useMotionPolicy()
  const modeTransition = indicator(policy)
  const settingsEnter = presence(policy, 'panel', 'x')
  const metaIn = stagger(policy)
  const metaItem = staggerItem(policy)
  const mobile = useMediaQuery('(max-width: 767px)')
  const selectMode = (next: 'cover' | 'lyrics') => {
    modeChosen.current = true
    if (next === 'lyrics') setLyricsVisited(true)
    setMode(next)
  }
  return <motion.div ref={scene} className="cinema-scene" data-mode={mode} data-controls-visible={chrome} data-reduced-motion={reduced || undefined} data-playing={playing || undefined} data-paused={paused || undefined} data-drift={effects.drift || undefined} data-transitions={effects.transitions || undefined} data-reacting={reacting || undefined}
    style={{ '--cinema-h': unwrapped, '--cinema-c': gray ? 0.012 : palette?.vivid ?? palette?.chroma ?? 0.035, '--cinema-h2': hue2, '--cinema-ambient': settings.ambient, '--cinema-blur': settings.blur, '--cinema-art-scale': settings.coverSize, '--fx-level': effects.level, '--cover-l': palette?.light ?? 0.3 } as CSSProperties}
    onKeyDown={(e) => {
      if (e.key === 'Escape' && settingsOpen) { e.preventDefault(); e.stopPropagation(); setSettingsOpen(false) }
    }}>
    {effects.backdrop && settings.blur > 0 && <CinemaBackdrop src={thumb} />}
    {/* Atmosphere: aurora de la portada (dos bandas con deriva lenta, solo transform). */}
    {effects.backdrop && <div className="cinema-aurora" aria-hidden><span /><span /></div>}
    <div className="cinema-light" aria-hidden />
    {/* Única reacción visible al audio: el polvo de luz (lee el analizador, no el CSS). */}
    {reacting && <CinemaParticles hue={unwrapped} />}
    {/* Desvanecimiento al cambiar de canción (siguiente/anterior): velo oscuro que se disipa. */}
    <div key={`fade:${entry?.uid ?? 'none'}`} className="cinema-swap-fade" aria-hidden />
    <AudioVisualizer enabled={visualizer} variant={settings.visualizerStyle} sensitivity={settings.sensitivity} onUnavailable={(message) => { setAnalysis(false); setVisualizerMessage(message) }} />
    <header className="cinema-header cinema-chrome">
      <div className="cinema-wordmark" aria-hidden>nezzen<span>cine</span></div>
      <div className="cinema-modes nz-rim" role="tablist" aria-label="Vista del modo cine">
        {(['cover', 'lyrics'] as const).map((value) => <button key={value} id={`cinema-tab-${value}`} role="tab" aria-selected={mode === value} aria-controls={`cinema-view-${value}`} tabIndex={mode === value ? 0 : -1} onClick={() => selectMode(value)} onKeyDown={(e) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); const next = e.key === 'Home' ? 'cover' : e.key === 'End' ? 'lyrics' : value === 'cover' ? 'lyrics' : 'cover'; selectMode(next); document.getElementById(`cinema-tab-${next}`)?.focus() }
        }}>{mode === value && <motion.span layoutId="cinema-mode" transition={modeTransition} aria-hidden className="cinema-mode-pill" />}<span className="relative">{value === 'cover' ? 'Portada' : 'Letras'}</span></button>)}
      </div>
      <div className="cinema-tools">
        <button className="nz-ctl cinema-icon" aria-label="Personalizar modo cine" title="Personalizar" aria-expanded={settingsOpen} aria-controls="cinema-settings" onClick={() => setSettingsOpen(!settingsOpen)}><Settings2 size={19} /></button>
        <button className="nz-ctl cinema-icon" aria-label={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'} title="Pantalla completa" onClick={() => void toggleFullscreen()}>{fullscreen ? <Minimize size={19} /> : <Maximize size={19} />}</button>
        <button className="nz-ctl cinema-icon" aria-label="Salir del modo cine" title="Volver a la biblioteca (Esc)" onClick={() => setOpen(false)}><X size={21} /></button>
      </div>
    </header>
    <main className="cinema-stage">
      <div id="cinema-view-cover" className="cinema-cover-view" role="tabpanel" aria-labelledby="cinema-tab-cover" hidden={mode !== 'cover'}>
        <div className="cinema-art-stage">
          <CinemaTilt enabled={effects.tilt}>
            <CinemaArtStack uid={entry?.uid ?? 'empty'} track={track} crossfade={effects.transitions} />
          </CinemaTilt>
        </div>
        <div className="cinema-meta-col">
        <motion.div className="cinema-metadata" key={`meta:${entry?.uid ?? 'empty'}`} variants={metaIn} initial="hidden" animate="shown">
          <motion.p className="cinema-eyebrow" variants={metaItem}>{entry ? 'Escuchando ahora' : 'Nezzen cine'}</motion.p>
          <motion.h1 variants={metaItem}>{track?.title ?? (entry ? 'Cargando canción…' : 'La música tiene su espacio.')}</motion.h1>
          <motion.p variants={metaItem} className="cinema-artist">{track?.artist ?? (entry ? 'Artista desconocido' : 'Elige una canción en tu biblioteca.')}</motion.p>
          {track?.album && <motion.p variants={metaItem} className="cinema-album">{track.album}</motion.p>}
          <motion.div variants={metaItem}>
            {settings.showTech && track && <CinemaTech track={track} />}
          </motion.div>
        </motion.div>
        {/* Fuera del bloque que se remonta con cada canción: la cola anima su reacomodo. */}
        {settings.upNext !== 'hidden' && <CinemaUpNext variant={settings.upNext === 'compact' || mobile ? 'compact' : 'immersive'} count={settings.upNextCount} showText={settings.upNextText} />}
        </div>
      </div>
      <div id="cinema-view-lyrics" className={cn('cinema-lyrics-view', !settings.showArtwork && 'cinema-lyrics-wide')} role="tabpanel" aria-labelledby="cinema-tab-lyrics" hidden={mode !== 'lyrics'}>
        <div className="cinema-lyrics-context">
          {settings.showArtwork && track && <TrackArtwork key={entry?.uid} track={track} variant="large" size={480} className="cinema-small-art" />}
          <h2>{track?.title ?? 'Nada en reproducción'}</h2>
          <p>{track?.artist ?? 'Artista desconocido'}</p>
          {track?.album && <p className="cinema-album">{track.album}</p>}
          {/* En Letras, versión discreta (oculta en móvil para no tapar las letras). */}
          {settings.upNext !== 'hidden' && !mobile && <div className="cinema-upnext-lyrics"><CinemaUpNext variant="compact" showText={settings.upNextText} /></div>}
        </div>
        {(lyricsVisited || mode === 'lyrics') && entry ? <LyricsContent accountId={accountId} trackId={entry.id} variant="cinema" active={mode === 'lyrics'} appearance={settings} onAutoScrollChange={(autoScroll) => update({ autoScroll })} /> : <p className="cinema-empty">Elige una canción para abrir sus letras.</p>}
      </div>
    </main>
    <footer className="cinema-footer cinema-chrome nz-rim" aria-label="Controles del modo cine">
      {(error || fullscreenError) && <p role={error ? 'alert' : 'status'} className="cinema-notice">{error ?? fullscreenError}</p>}
      <CinemaProgress />
      <CinemaTransport />
    </footer>
    {settingsOpen && <motion.aside id="cinema-settings" className="cinema-settings nz-scroll" aria-label="Personalizar modo cine" initial={settingsEnter.initial} animate={settingsEnter.animate} transition={settingsEnter.transition}>
      <div className="cinema-settings-heading"><h2>Tu modo cine</h2><button className="nz-ctl cinema-icon" aria-label="Cerrar personalización" onClick={() => setSettingsOpen(false)}><X size={18} /></button></div>
      <CinemaPreferences settings={settings} update={update} ready={ready} />
      {degraded && <p role="status" className="cinema-notice">Calidad automática: se redujeron los efectos para mantener la fluidez.</p>}
      {preferenceError && <p role="alert" className="cinema-notice">No se pudieron guardar o cargar los ajustes: {preferenceError.message}</p>}
      <fieldset className="cinema-preference-group"><legend>Sonido en imagen</legend>
        <button className="cinema-visualizer-toggle" onClick={() => void toggleVisualizer()} aria-pressed={visualizer} disabled={enabling}><AudioLines size={18} /><span>Visualizador sutil</span>{enabling ? <Loader2 size={16} className="animate-spin" /> : visualizer && <Check size={16} />}</button>
        <label>Forma<select aria-label="Forma del visualizador" value={settings.visualizerStyle} disabled={!ready} onChange={(e) => update({ visualizerStyle: e.target.value as CinemaSettings['visualizerStyle'] })}><option value="bars">Frecuencias</option><option value="wave">Onda</option></select></label>
        <label>Sensibilidad <span>{settings.sensitivity.toFixed(1)}×</span><input aria-label="Sensibilidad del visualizador" type="range" min={0.5} max={2} step={0.1} value={settings.sensitivity} disabled={!ready} onChange={(e) => update({ sensitivity: Number(e.target.value) })} /></label>
        {visualizerMessage && <p role="status" className="cinema-notice">{visualizerMessage}</p>}
      </fieldset>
    </motion.aside>}
  </motion.div>
}

/** Inclinación de la portada (máx. 3°) que sigue al puntero preciso. Escribe variables CSS
 *  directamente en el elemento: sin estado de React ni bucle propio; la transición CSS
 *  suaviza el movimiento y al salir vuelve a 0. */
function CinemaTilt({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!enabled || !el) return
    const stage = el.parentElement ?? el
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return
      const box = el.getBoundingClientRect()
      const x = Math.max(-1, Math.min(1, (e.clientX - box.left - box.width / 2) / (box.width / 2)))
      const y = Math.max(-1, Math.min(1, (e.clientY - box.top - box.height / 2) / (box.height / 2)))
      el.style.setProperty('--tilt-x', `${(-y * TILT_MAX_DEG).toFixed(2)}deg`)
      el.style.setProperty('--tilt-y', `${(x * TILT_MAX_DEG).toFixed(2)}deg`)
    }
    const reset = () => {
      el.style.removeProperty('--tilt-x')
      el.style.removeProperty('--tilt-y')
    }
    stage.addEventListener('pointermove', move)
    stage.addEventListener('pointerleave', reset)
    return () => {
      stage.removeEventListener('pointermove', move)
      stage.removeEventListener('pointerleave', reset)
      reset()
    }
  }, [enabled])
  return <div ref={ref} className="cinema-tilt" data-tilt={enabled || undefined}>{children}</div>
}

type CinemaTrack = ReturnType<typeof useTrackMeta>
type ArtLayer = { uid: string; track: CinemaTrack; leaving?: boolean }

/** Portada con fundido cruzado (≈420 ms): la saliente se desvanece y retrocede mientras entra
 *  la nueva. Como máximo dos capas: un cambio rápido descarta la saliente anterior al
 *  instante, así que nunca se acumulan ni se ve la portada de otra canción en primer plano.
 *  Sin portada, la capa nueva es el disco vacío y la anterior se funde igualmente.
 *  Sin transiciones (movimiento reducido o intensidad desactivada) el cambio es inmediato. */
/** Proporción real de la portada (--ar) para que el marco se ajuste a su forma y llene el
 *  escenario sin franjas, también con imágenes pequeñas o ya en caché. */
function fitArt(el: HTMLElement | null) {
  const img = el?.querySelector('img')
  if (img && img.naturalWidth && img.naturalHeight) el!.style.setProperty('--ar', String(img.naturalWidth / img.naturalHeight))
}

/** Sentido del cambio según el orden real de reproducción (aleatorio incluido): atrás si la
 *  nueva va antes que la anterior. Dar la vuelta a la cola apila la saliente → cuenta como avance. */
function swapDirection(from: string, to: string): 'next' | 'prev' {
  const s = usePlayerStore.getState()
  // Avanzar apila la saliente en el historial; volver la saca: es la señal más fiable.
  if (s.history[s.history.length - 1] === from) return 'next'
  if (s.history.length && !s.history.includes(from)) return 'prev'
  const order = s.shuffle && s.shuffleOrder.length ? s.shuffleOrder : s.queue.map((q) => q.uid)
  const a = order.indexOf(from), b = order.indexOf(to)
  if (a < 0 || b < 0) return 'next'
  return b < a ? 'prev' : 'next'
}

function CinemaArtStack({ uid, track, crossfade }: { uid: string; track: CinemaTrack; crossfade: boolean }) {
  const [layers, setLayers] = useState<ArtLayer[]>([{ uid, track }])
  const [shown, setShown] = useState<{ uid: string; track: CinemaTrack }>({ uid, track })
  const [dir, setDir] = useState<'next' | 'prev'>('next')
  if (uid !== shown.uid) {
    setDir(swapDirection(shown.uid, uid))
    // La saliente conserva la última portada que se vio de su canción.
    const outgoing: ArtLayer = { uid: shown.uid, track: shown.track, leaving: true }
    setLayers(crossfade ? [outgoing, { uid, track }] : [{ uid, track }])
    setShown({ uid, track })
  } else if (track !== shown.track) {
    setShown({ uid, track })
  }
  const leavingUid = layers.find((layer) => layer.leaving)?.uid
  useEffect(() => {
    if (!leavingUid) return
    const timer = setTimeout(() => setLayers((all) => all.filter((layer) => !layer.leaving)), 680)
    return () => clearTimeout(timer)
  }, [leavingUid])
  return <div className="cinema-art-stack" data-dir={dir}>
    {layers.map((layer) => {
      const art = layer.leaving ? layer.track : track
      return <div key={`${layer.uid}:${layer.leaving ? 'out' : 'in'}`} className="cinema-art-layer" data-leaving={layer.leaving || undefined} aria-hidden={layer.leaving || undefined} ref={fitArt} onLoadCapture={(e) => fitArt(e.currentTarget)}>
        {art ? <TrackArtwork track={art} variant="xl" size={640} className="cinema-art" /> : <div className="cinema-art cinema-art-empty" role="img" aria-label="Sin portada"><Disc3 size={80} strokeWidth={0.75} /></div>}
      </div>
    })}
  </div>
}

/** Misma URL cacheada que la portada: el navegador la reutiliza, Drive no se consulta.
 *  Al cambiar de canción la capa anterior se funde con la nueva (dos capas como máximo). */
function CinemaBackdrop({ src }: { src: string | null }) {
  const [layers, setLayers] = useState<{ src: string; id: number }[]>(() => (src ? [{ src, id: 0 }] : []))
  const [loaded, setLoaded] = useState<Record<number, boolean>>({})
  const [prevSrc, setPrevSrc] = useState(src)
  const [nextId, setNextId] = useState(1)
  if (src !== prevSrc) {
    setPrevSrc(src)
    setNextId(nextId + 1)
    setLayers((current) => [...current.slice(-1), ...(src ? [{ src, id: nextId }] : [])])
  }
  const newest = layers.at(-1)
  // Solo la capa de la canción actual puede verse: sin portada, la anterior se funde a 0
  // (nunca se muestra la portada de otra canción).
  const current = newest?.src === src ? newest : undefined
  const currentReady = !current || !!loaded[current.id]
  const stale = layers.some((layer) => layer !== current)
  // Retirar las capas salientes cuando la nueva ya es visible (o si no hay nueva).
  useEffect(() => {
    if (!stale || !currentReady) return
    const timer = setTimeout(() => {
      setLayers((all) => all.filter((layer) => layer === current))
      setLoaded((all) => (current && all[current.id] ? { [current.id]: true } : {}))
    }, 1200)
    return () => clearTimeout(timer)
  }, [stale, currentReady, current])
  return <div className="cinema-backdrop-stack" aria-hidden>
    {layers.map((layer) => <img key={layer.id} className="cinema-backdrop" data-loaded={!!loaded[layer.id] && layer === current} src={layer.src} alt=""
      onLoad={() => setLoaded((current) => ({ ...current, [layer.id]: true }))} onError={(e) => { e.currentTarget.hidden = true }} />)}
  </div>
}

function CinemaTech({ track }: { track: NonNullable<ReturnType<typeof useTrackMeta>> }) {
  const parts = [
    (track.codec ?? track.extension)?.toUpperCase(),
    track.bitrate_kbps && `${track.bitrate_kbps} kbps`,
    track.sample_rate_hz && `${(track.sample_rate_hz / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} kHz`,
    track.bits_per_sample && `${track.bits_per_sample} bit`,
  ].filter(Boolean)
  return parts.length ? <p className="cinema-tech" aria-label="Información técnica">{parts.join(' · ')}</p> : null
}

function CinemaProgress() {
  const position = usePlayerStore((s) => s.position)
  const duration = usePlayerStore((s) => s.duration)
  const has = usePlayerStore((s) => !!s.currentUid)
  const seek = usePlayerStore((s) => s.seek)
  const playing = usePlayerStore((s) => s.status === 'playing')
  const buffering = useLoadingVisible()
  const buffered = usePlayerStore((s) => s.buffered)
  const uid = usePlayerStore((s) => s.currentUid)
  const rate = usePlayerStore((s) => s.speedFor(s.current()?.id))
  const value = Math.min(Math.max(position, 0), duration || 0)
  return <div className="cinema-progress">
    <span>{fmtTime(value)}</span><WaveSeekBar variant="cinema" rate={rate} value={value} max={duration} buffer={buffered} playing={playing} buffering={buffering} disabled={!has || !duration} onSeek={seek} trackKey={uid ?? undefined} /><span>{fmtTime(duration)}</span>
  </div>
}

function CinemaTransport() {
  const has = usePlayerStore((s) => !!s.currentUid)
  const wantsPlay = usePlayerStore((s) => s.wantsPlay)
  const loading = useLoadingVisible()
  const shuffle = usePlayerStore((s) => s.shuffle)
  const repeat = usePlayerStore((s) => s.repeat)
  const volume = usePlayerStore((s) => s.volume)
  const muted = usePlayerStore((s) => s.muted)
  const currentId = usePlayerStore((s) => s.current()?.id)
  const rate = usePlayerStore((s) => s.speedFor(currentId))
  const { prev, next, togglePlay, toggleShuffle, cycleRepeat, toggleMute, setVolume, setTrackSpeed } = usePlayerStore.getState()
  return <div className="cinema-transport">
    <div className="cinema-rate"><select aria-label="Velocidad de esta canción" value={rate} disabled={!has} onChange={(e) => currentId && setTrackSpeed(currentId, Number(e.target.value))}>
      {(!SPEEDS.some((r) => r === rate) ? [...SPEEDS, rate].sort((a, b) => a - b) : SPEEDS).map((r) => <option key={r} value={r}>{r.toLocaleString('es', { maximumFractionDigits: 2 })}×</option>)}
    </select></div>
    <div className="cinema-playback">
      <button className="nz-ctl cinema-icon cinema-secondary" disabled={!has} aria-label="Aleatorio" aria-pressed={shuffle} onClick={toggleShuffle}><Shuffle size={18} /></button>
      <button className="nz-ctl cinema-icon" disabled={!has} aria-label="Anterior" onClick={prev}><SkipBack size={22} /></button>
      <button className="nz-ctl-primary cinema-play" disabled={!has} aria-label={wantsPlay ? 'Pausar' : 'Reproducir'} onClick={togglePlay}>{loading ? <Loader2 size={23} className="animate-spin" /> : wantsPlay ? <Pause size={23} fill="currentColor" /> : <Play size={23} fill="currentColor" />}</button>
      <button className="nz-ctl cinema-icon" disabled={!has} aria-label="Siguiente" onClick={() => next()}><SkipForward size={22} /></button>
      <button className="nz-ctl cinema-icon cinema-secondary" disabled={!has} aria-label={repeat === 'one' ? 'Repetir canción' : repeat === 'all' ? 'Repetir cola' : 'Repetición desactivada'} aria-pressed={repeat !== 'off'} onClick={cycleRepeat}>{repeat === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}</button>
    </div>
    <div className="cinema-volume"><button className="nz-ctl cinema-icon" aria-label={muted ? 'Activar sonido' : 'Silenciar'} onClick={toggleMute}>{muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}</button><VolumeSlider value={muted ? 0 : volume} onChange={setVolume} className="cinema-volume-slider" /></div>
  </div>
}

function CinemaPreferences({ settings: s, update, ready }: { settings: CinemaSettings; update: (patch: Partial<CinemaSettings>) => void; ready: boolean }) {
  return <>
    <fieldset disabled={!ready} className="cinema-preference-group"><legend>Letras a tu manera</legend>
      <label>Tipografía<select aria-label="Tipografía de cine" value={s.font} onChange={(e) => update({ font: e.target.value as CinemaSettings['font'] })}><option value="sans">Sans</option><option value="serif">Serif</option><option value="mono">Monoespaciada</option></select></label>
      <label>Tamaño <span>{s.fontSize} px</span><input aria-label="Tamaño de letras en cine" type="range" min={24} max={72} step={1} value={s.fontSize} onChange={(e) => update({ fontSize: Number(e.target.value) })} /></label>
      <label>Alineación<select aria-label="Alineación de letras en cine" value={s.align} onChange={(e) => update({ align: e.target.value as CinemaSettings['align'] })}><option value="left">Izquierda</option><option value="center">Centro</option><option value="right">Derecha</option></select></label>
      <label>Resaltado <span>{Math.round(s.highlight * 100)} %</span><input aria-label="Intensidad del resaltado" type="range" min={0.55} max={1} step={0.05} value={s.highlight} onChange={(e) => update({ highlight: Number(e.target.value) })} /></label>
      <label>Espacio entre líneas <span>{s.lineSpacing.toFixed(1)}</span><input aria-label="Espaciado entre líneas" type="range" min={1.2} max={2.2} step={0.1} value={s.lineSpacing} onChange={(e) => update({ lineSpacing: Number(e.target.value) })} /></label>
      <label className="cinema-check"><input type="checkbox" checked={s.autoScroll} onChange={(e) => update({ autoScroll: e.target.checked })} /> Seguir letras automáticamente</label>
      <label className="cinema-check"><input type="checkbox" checked={s.showArtwork} onChange={(e) => update({ showArtwork: e.target.checked })} /> Portada pequeña en Letras</label>
    </fieldset>
    <fieldset disabled={!ready} className="cinema-preference-group"><legend>Efectos visuales</legend>
      <label>Intensidad<select aria-label="Intensidad visual" value={s.intensity} onChange={(e) => update({ intensity: e.target.value as CinemaSettings['intensity'] })}><option value="off">Desactivada</option><option value="subtle">Sutil</option><option value="immersive">Inmersiva</option></select></label>
      <label>Calidad<select aria-label="Calidad de efectos" value={s.quality} onChange={(e) => update({ quality: e.target.value as CinemaSettings['quality'] })}><option value="auto">Automática</option><option value="high">Alta</option><option value="low">Baja</option></select><small>La calidad limita el coste de renderizado; la intensidad, cuánto se notan los efectos.</small></label>
      <label className="cinema-check"><input type="checkbox" checked={s.reducedMotion} onChange={(e) => update({ reducedMotion: e.target.checked })} /> Animaciones reducidas</label>
    </fieldset>
    <fieldset disabled={!ready} className="cinema-preference-group"><legend>Ambiente y controles</legend>
      <label>Vista al abrir<select aria-label="Vista inicial del modo cine" value={s.initialMode} onChange={(e) => update({ initialMode: e.target.value as CinemaSettings['initialMode'] })}><option value="cover">Portada</option><option value="lyrics">Letras</option></select></label>
      <label>Tamaño de portada <span>{Math.round(s.coverSize * 100)} %</span><input aria-label="Tamaño de portada" type="range" min={0.7} max={1.15} step={0.05} value={s.coverSize} onChange={(e) => update({ coverSize: Number(e.target.value) })} /></label>
      <label>Luz ambiental <span>{Math.round(s.ambient * 100)} %</span><input aria-label="Intensidad ambiental" type="range" min={0} max={1} step={0.05} value={s.ambient} onChange={(e) => update({ ambient: Number(e.target.value) })} /></label>
      <label>Desenfoque de fondo <span>{Math.round(s.blur * 100)} %</span><input aria-label="Intensidad de desenfoque" type="range" min={0} max={1} step={0.05} value={s.blur} onChange={(e) => update({ blur: Number(e.target.value) })} /></label>
      <label>Vista de siguientes canciones<select aria-label="Vista de siguientes canciones" value={s.upNext} disabled={!ready} onChange={(e) => update({ upNext: e.target.value as CinemaSettings['upNext'] })}><option value="immersive">Inmersiva</option><option value="compact">Compacta</option><option value="hidden">Oculta</option></select></label>
      {s.upNext === 'immersive' && <label>Portadas en la cola <span>{s.upNextCount}</span><input aria-label="Portadas visibles en la cola" type="range" min={2} max={6} step={1} value={s.upNextCount} disabled={!ready} onChange={(e) => update({ upNextCount: Number(e.target.value) })} /></label>}
      {s.upNext !== 'hidden' && <label className="cinema-check"><input type="checkbox" checked={s.upNextText} onChange={(e) => update({ upNextText: e.target.checked })} /> Título de la siguiente canción</label>}
      <label className="cinema-check"><input type="checkbox" checked={s.showTech} onChange={(e) => update({ showTech: e.target.checked })} /> Información técnica</label>
      <label>Ocultar controles tras<input aria-label="Ocultar controles tras (segundos)" type="number" min={0} max={30} step={1} value={s.idleSeconds} onChange={(e) => e.target.value !== '' && update({ idleSeconds: Number(e.target.value) })} /><small>Segundos de inactividad. Usa 0 para dejarlos visibles.</small></label>
    </fieldset>
  </>
}
