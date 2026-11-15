import { lyricsTiming, timingLabels, timingHints } from './format'
import { ChevronDown, Globe, Loader2, LocateFixed, Maximize2, Mic2, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react'
import { TrackArtwork } from '../library/Artwork'
import { CINEMA_ACTIVE_ANCHOR, CINEMA_LINE_OPACITY, CINEMA_LINE_OPACITY_IDLE } from './lineOpacity'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { useSession } from '../auth/useSession'
import { useLibraryStore } from '../library/libraryStore'
import { usePlayerStore } from '../player/playerStore'
import { useTrackMeta } from '../player/queueMeta'
import { fmtTime } from '../player/media'
import { cn } from '../../lib/utils'
import { confirmEdit, discardPreview, previewEdit, type Preview } from '../editor/api'
import { LyricsEditor } from './LyricsEditor'
import { OnlineLyricsSearch } from './OnlineLyricsSearch'
import { useLyrics } from './useLyrics'
import { type LyricsSettings, useLyricsSettings } from './useLyricsSettings'
import { activeLyricTime, lyricSeekTime } from './timing'
import { KaraokeLine } from './KaraokeLine'

const button = 'rounded-full border border-line px-3 py-1.5 text-[11px] text-muted hover:bg-hover hover:text-fg disabled:opacity-45'
const select = 'min-w-0 rounded-lg border border-line bg-hover px-2 py-1.5 text-[12px] text-fg'
const sourceLabel = { embedded: 'Incrustadas en el audio', lrc_file: 'Archivo LRC de Drive', manual: 'Corrección local', none: 'Sin fuente' }

export interface CinemaLyricsAppearance {
  font: LyricsSettings['font']
  fontSize: number
  align: LyricsSettings['align']
  highlight: number
  lineSpacing: number
  autoScroll: boolean
}

interface LyricsPresentation {
  expanded?: boolean
  variant?: 'panel' | 'cinema'
  /** Mantener montado al alternar vistas conserva borradores y seguimiento manual. */
  active?: boolean
  appearance?: CinemaLyricsAppearance
  onAutoScrollChange?: (value: boolean) => void
}

interface LyricsContentProps extends LyricsPresentation {
  accountId: string
  trackId: string
}

/** Sigue la canción actual; sin reproducción permite preparar la seleccionada. */
export function LyricsPanel(props: LyricsPresentation) {
  const accountId = useSession().data?.account?.id
  const currentId = usePlayerStore((s) => s.current()?.id)
  const focusedId = useLibraryStore((s) => s.focusedTrackId)
  const trackId = currentId ?? focusedId
  if (!accountId || !trackId) return <div className="nz-state py-10"><span className="nz-state-orb" aria-hidden><Mic2 size={24} /></span><p className="nz-state-text">Selecciona o reproduce una canción para ver sus letras.</p></div>
  return <LyricsContent accountId={accountId} trackId={trackId} {...props} />
}

export function LyricsContent(props: LyricsContentProps) {
  // Una pista/cuenta distinta descarta editor, errores y seguimiento de la anterior.
  return <LyricsTrack key={`${props.accountId}:${props.trackId}`} {...props} />
}

function LyricsTrack({ accountId, trackId, expanded, variant = 'panel', active: visible = true, appearance, onAutoScrollChange }: LyricsContentProps) {
  const cinema = variant === 'cinema'
  const { query, refresh, save, offset, reset } = useLyrics(accountId, trackId)
  const { settings, update, ready, error: settingsError } = useLyricsSettings(accountId)
  const track = useTrackMeta(trackId)
  const currentId = usePlayerStore((s) => s.current()?.id)
  const position = usePlayerStore((s) => s.position)
  const duration = usePlayerStore((s) => s.duration)
  const seek = usePlayerStore((s) => s.seek)
  const data = query.data
  const isCurrent = currentId === trackId
  const [drivePreview, setDrivePreview] = useState<Preview | null>(null)
  const [driveBusy, setDriveBusy] = useState(false)
  const [driveError, setDriveError] = useState<Error | null>(null)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => () => { if (drivePreview) void discardPreview(drivePreview.token).catch(() => {}) }, [drivePreview])
  const prepareLyrics = async (content: string) => {
    setDriveBusy(true); setDriveError(null)
    try {
      const preview = await previewEdit(trackId, { lyrics: content }, null, 'drive')
      if (mounted.current) setDrivePreview(preview)
      else await discardPreview(preview.token)
    }
    catch (error) { setDriveError(error instanceof Error ? error : new Error('No se pudo revisar la letra.')) }
    finally { setDriveBusy(false) }
  }
  const confirmLyrics = async () => {
    if (!drivePreview) return
    setDriveBusy(true); setDriveError(null)
    try {
      await confirmEdit(trackId, drivePreview.token)
      setDrivePreview(null); setEditing(false); setSearchingOnline(false); setCustomDraft(null)
      await refresh.mutateAsync()
    } catch (error) { setDriveError(error instanceof Error ? error : new Error('No se pudo guardar en Drive.')) }
    finally { setDriveBusy(false) }
  }
  const [editing, setEditing] = useState(false)
  const [focusLyrics, setFocusLyrics] = useState(false)
  const [searchingOnline, setSearchingOnline] = useState(false)
  const [customDraft, setCustomDraft] = useState<string | null>(null)
  const [following, setFollowing] = useState(true)
  const [toolsOpen, setToolsOpen] = useState<boolean | null>(null)
  const [offsetError, setOffsetError] = useState<string | null>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const toolsRef = useRef<HTMLDetailsElement>(null)
  const busy = driveBusy || refresh.isPending || save.isPending || offset.isPending || reset.isPending
  const error = (!editing || drivePreview ? driveError : null) ?? refresh.error ?? reset.error ?? offset.error ?? query.error
  const hasText = !!data?.content
  const defaultOpen = !query.isPending && (!hasText || !!error || !!data?.error || !!offsetError)
  const isToolsOpen = toolsOpen ?? defaultOpen

  useEffect(() => {
    if (!isToolsOpen) return
    const onMouseDown = (e: MouseEvent) => {
      if (toolsRef.current && !toolsRef.current.contains(e.target as Node)) {
        setToolsOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setToolsOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [isToolsOpen])

  const activeTime = data?.synced && isCurrent ? activeLyricTime(data.lines, position, data.offset_ms) : null
  const autoScroll = cinema && appearance ? appearance.autoScroll : settings.autoScroll
  useEffect(() => {
    if (!visible || activeTime === null || !autoScroll || !following || editing) return
    const region = textRef.current
    const line = region?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!region || !line) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // Geometría relativa a la región: no depende de qué ancestro sea el offsetParent.
    const offset = line.getBoundingClientRect().top - region.getBoundingClientRect().top + region.scrollTop
    const anchor = cinema ? CINEMA_ACTIVE_ANCHOR : 0.5
    region.scrollTo({ top: Math.max(0, offset - region.clientHeight * anchor + line.clientHeight / 2), behavior: reduced ? 'auto' : 'smooth' })
  }, [activeTime, following, autoScroll, editing, visible, focusLyrics, cinema])
  const setOffset = (value: number) => {
    if (!Number.isInteger(value) || Math.abs(value) > 600000) return setOffsetError('El desfase debe ser un entero entre −600000 y 600000 ms.')
    setOffsetError(null)
    if (value !== data?.offset_ms) offset.mutate(value)
  }
  const fontName = cinema && appearance ? appearance.font : settings.font
  const font = fontName === 'serif' ? 'Georgia, Cambria, serif' : fontName === 'mono' ? 'ui-monospace, monospace' : 'var(--font-sans, ui-sans-serif), system-ui, sans-serif'
  const textStyle: CSSProperties = {
    fontFamily: font,
    fontSize: cinema && appearance ? appearance.fontSize : settings.size,
    textAlign: cinema && appearance ? appearance.align : settings.align,
    ...(cinema && appearance ? { lineHeight: appearance.lineSpacing, '--lyric-highlight': appearance.highlight, '--lyric-origin': appearance.align } : {}),
  }
  // Distancia de cada línea a la activa (0–3) para graduar la opacidad en Cine.
  const activeIndex = cinema && data?.synced && activeTime !== null ? data.lines.findIndex((l) => l.time_ms === activeTime) : -1
  const distance = (i: number, time: number) => activeIndex < 0 ? undefined : time === activeTime ? 0 : Math.min(3, Math.abs(i - activeIndex))
  const lineOpacity = (d: number | undefined) => d === undefined ? CINEMA_LINE_OPACITY_IDLE : CINEMA_LINE_OPACITY[d]
  const offsetControl = hasText && data.synced && (
    <div className="space-y-1.5 rounded-xl border border-line/70 bg-card/60 p-3 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-fg">Desfase de sincronización</span>
        {data.offset_ms !== 0 && (
          <button
            type="button"
            className="text-[10px] font-medium text-accent hover:underline"
            onClick={() => setOffset(0)}
            disabled={busy}
          >
            Restablecer (0 ms)
          </button>
        )}
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="shrink-0 rounded-lg border border-line bg-hover px-2.5 py-1 text-[11px] font-medium text-muted hover:text-fg hover:border-line-strong active:scale-95 transition-all"
          onClick={() => setOffset(data.offset_ms - 250)}
          disabled={busy}
          title="Adelantar 250 ms"
        >
          −250 ms
        </button>
        <label className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-bg/80 px-2.5 py-1 text-[11px] text-muted">
          <span>Desfase</span>
          <input
            key={data.offset_ms}
            aria-label="Desfase de letras (ms)"
            type="number"
            min={-600000}
            max={600000}
            step={100}
            defaultValue={data.offset_ms}
            disabled={busy}
            onBlur={(e) => setOffset(Number(e.currentTarget.value))}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className="w-16 bg-transparent text-center font-mono tabular-nums text-fg focus:outline-none"
          />
          <span>ms</span>
        </label>
        <button
          type="button"
          className="shrink-0 rounded-lg border border-line bg-hover px-2.5 py-1 text-[11px] font-medium text-muted hover:text-fg hover:border-line-strong active:scale-95 transition-all"
          onClick={() => setOffset(data.offset_ms + 250)}
          disabled={busy}
          title="Retrasar 250 ms"
        >
          +250 ms
        </button>
      </div>
      <p className="text-[10px] text-muted leading-tight">Un valor positivo retrasa las letras.</p>
    </div>
  )
  const tools = (
    <div className="space-y-3">
      {(error || data?.error || offsetError) && (
        <div role="alert" className="space-y-1 rounded-xl bg-red-500/10 border border-red-500/20 p-2.5">
          <p className="text-[12px] text-red-400 font-medium">
            {offsetError ?? error?.message ?? data?.error}
          </p>
          {(data?.error?.includes('2.000') || data?.error?.includes('Drive')) && (
            <p className="text-[11px] text-muted">
              La carpeta de Drive supera el límite de escaneo. Puedes buscar la letra directamente en internet abajo y guardarla para esta canción.
            </p>
          )}
          {hasText && <span className="block text-[11px] text-muted">Se conservan las letras anteriores.</span>}
        </div>
      )}
      <div className="grid grid-cols-1 gap-2">
        <button
          type="button"
          className={`${button} w-full justify-center bg-accent/15 border-accent/40 text-accent font-medium hover:bg-accent/25 flex items-center gap-2 py-1.5 shadow-sm`}
          disabled={busy || query.isPending}
          onClick={() => {
            setSearchingOnline((v) => !v)
            setEditing(false)
            setToolsOpen(false)
          }}
        >
          <Globe size={13} /> <span>{searchingOnline ? 'Cerrar buscador' : 'Buscar en internet y escoger'}</span>
        </button>
        <button
          type="button"
          className={`${button} w-full justify-center flex items-center gap-2 py-1.5`}
          disabled={busy || query.isPending}
          onClick={() => {
            save.reset()
            setCustomDraft(null)
            setEditing((v) => !v)
            setSearchingOnline(false)
            setToolsOpen(false)
          }}
        >
          Importar o corregir letra
        </button>
        <button
          type="button"
          className={`${button} w-full justify-center flex items-center gap-2 py-1.5`}
          disabled={busy || query.isPending}
          onClick={() => refresh.mutate()}
          aria-label="Volver a buscar letras"
        >
          {refresh.isPending ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          <span>Buscar de nuevo</span>
        </button>
        {data?.source === 'manual' && (
          <button
            type="button"
            className={`${button} w-full justify-center py-1.5 text-muted hover:text-fg`}
            disabled={busy}
            onClick={() => reset.mutate()}
          >
            Restaurar fuente original
          </button>
        )}
      </div>
      {offsetControl}
    </div>
  )
  return (
    <section aria-label="Letras de la canción" data-focus={cinema && focusLyrics || undefined} className={cn('flex min-h-0 flex-col gap-3', cinema && 'cinema-lyrics')}>
      {/* Barra de cabecera / herramientas unificada */}
      <div className={cn(
        cinema
          ? 'cinema-lyrics-toolbar'
          : 'flex flex-wrap items-center justify-between gap-2.5 border-b border-line pb-2.5'
      )}>
        {/* Indicadores y estado a la izquierda: título/modo + etiquetas de sincronización y fuente */}
        <div className={cn(cinema && 'cinema-lyrics-status', 'flex flex-wrap items-center gap-2 min-w-0')}>
          {!cinema && !expanded && track && (
            <div className="flex min-w-0 items-center gap-3 mr-1">
              <TrackArtwork track={track} size={40} className="nz-art-frame rounded-xl" />
              <div className="min-w-0">
                <h2 className="truncate text-[13px] font-semibold leading-tight">{track.title}</h2>
                <p className="truncate text-[11px] text-muted">{track.artist ?? 'Artista desconocido'}</p>
              </div>
            </div>
          )}

          {!cinema && <div
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold tracking-tight transition-all bg-hover text-fg border border-line"
          >
            {hasText && data?.synced ? (
              <>
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-accent" />
                </span>
                <span>Sigue la voz</span>
              </>
            ) : (
              <span>Letra de la canción</span>
            )}
          </div>}

          <p
            role="status"
            className={cinema
              ? 'cinema-lyrics-meta'
              : 'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors m-0 bg-accent/10 text-accent border border-accent/20'}
          >
            {cinema && hasText && data?.synced && <span className="cinema-lyrics-live" aria-hidden />}
            {hasText && data && lyricsTiming(data.synced, data.lines) === 'word' && <Sparkles size={11} className={cinema ? undefined : 'text-accent'} />}
            {query.isPending
              ? 'Buscando letras…'
              : hasText && data
              ? timingLabels[lyricsTiming(data.synced, data.lines)]
              : data?.status === 'none'
              ? 'Sin letras disponibles'
              : data?.status === 'error' || query.isError
              ? 'Error al obtener letras'
              : 'Letras pendientes'}
          </p>

          {data?.source && data.source !== 'none' && (
            <p
              className={cinema
                ? 'cinema-lyrics-meta'
                : 'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] transition-colors m-0 bg-hover text-muted border border-line'}
            >
              {sourceLabel[data.source]}
            </p>
          )}
        </div>

        {/* Acciones interactivas a la derecha */}
        <div className="flex flex-wrap items-center gap-2">
          {hasText && data.synced && !editing && (
            <button
              type="button"
              className={cn(
                button,
                'flex items-center gap-1.5 transition-all text-[11px]',
                cinema && 'cinema-follow',
                cinema && !following
                  ? 'bg-accent text-accent-fg border-accent font-semibold shadow-md hover:brightness-110 animate-pulse'
                  : following && autoScroll
                  ? 'text-accent border-accent/40 bg-accent/10'
                  : 'text-muted'
              )}
              aria-pressed={following && autoScroll}
              onClick={() => {
                setFollowing(true)
                if (!autoScroll) {
                  if (cinema) onAutoScrollChange?.(true)
                  else update({ autoScroll: true })
                }
              }}
              aria-label="Seguir canción"
            >
              <LocateFixed size={12} className={cinema && !following ? 'text-accent-fg' : 'text-accent'} />
              <span>{cinema && !following ? 'Volver a la letra actual' : 'Seguir canción'}</span>
            </button>
          )}

          {cinema && !hasText ? null : cinema || expanded ? (
            <div className="relative">
              <details
                ref={toolsRef}
                className={cn('nz-scroll text-[12px] group', cinema ? 'cinema-lyrics-tools' : 'relative')}
                open={isToolsOpen}
              >
                <summary
                  className={cn(
                    button,
                    'cursor-pointer list-none [&::-webkit-details-marker]:hidden flex items-center gap-1.5 hover:text-fg hover:border-line-strong select-none',
                    isToolsOpen && 'bg-hover text-fg border-line-strong'
                  )}
                  onClick={(e) => {
                    e.preventDefault()
                    setToolsOpen(!isToolsOpen)
                  }}
                >
                  <SlidersHorizontal size={12} className="opacity-80" />
                  <span className="cinema-tool-label">Opciones de letra</span>
                  <ChevronDown size={11} className={cn('cinema-tool-label opacity-70 transition-transform duration-200', isToolsOpen && 'rotate-180')} />
                </summary>
                <div
                  className={cn(
                    'mt-2.5 z-50',
                    cinema
                      ? 'cinema-lyrics-tools-panel'
                      : 'absolute right-0 top-full w-80 max-w-[calc(100vw-32px)] rounded-2xl border border-line bg-card p-4 shadow-2xl'
                  )}
                >
                  {hasText && (
                    <p className="mb-3 text-[12px] leading-relaxed text-muted border-b border-line/50 pb-2.5">
                      {timingHints[lyricsTiming(data.synced, data.lines)]} El enriquecimiento de metadatos no determina el tipo de letra.
                    </p>
                  )}
                  {tools}
                </div>
              </details>
            </div>
          ) : null}

          {cinema && (
            <button
              type="button"
              className={cn(
                button,
                'flex items-center gap-1.5 transition-all text-[11px]',
                focusLyrics
                  ? 'bg-fg text-bg border-fg font-semibold shadow-md'
                  : 'text-muted hover:text-fg hover:border-white/30'
              )}
              aria-pressed={focusLyrics}
              onClick={() => setFocusLyrics((value) => !value)}
            >
              <Maximize2 size={12} />
              <span className="cinema-tool-label">Solo letras</span>
            </button>
          )}
        </div>
      </div>

      {!cinema && !expanded && <div className="mt-2">{tools}</div>}

      {/* Buscador de letras en internet */}
      {searchingOnline && (
        <div className="rounded-2xl border border-line bg-card/95 p-4 shadow-2xl backdrop-blur-xl">
          <OnlineLyricsSearch
            trackId={trackId}
            trackTitle={track?.title}
            trackArtist={track?.artist}
            trackAlbum={track?.album}
            trackDuration={duration || (track?.duration_ms ? track.duration_ms / 1000 : null)}
            busy={busy}
            onClose={() => setSearchingOnline(false)}
            onChooseLyric={async (content) => {
              await prepareLyrics(content)
            }}
            onEditInManualEditor={(content) => {
              setCustomDraft(content)
              setSearchingOnline(false)
              setEditing(true)
            }}
          />
        </div>
      )}

      {/* Editor manual de letras */}
      {editing && !drivePreview && (
        <div className="rounded-2xl border border-line bg-card/95 p-4 shadow-2xl backdrop-blur-xl">
          <LyricsEditor
            content={customDraft ?? data?.content ?? null}
            synced={data?.synced ?? false}
            busy={driveBusy}
            error={driveError}
            hint="La letra se escribirá dentro de esta canción de Drive después de revisar y confirmar. No se guarda una copia local."
            saveLabel="Revisar letra para Drive"
            onCancel={() => { setEditing(false); setCustomDraft(null) }}
            onSave={async (body) => { await prepareLyrics(body.content) }}
          />
        </div>
      )}

      {/* Confirmación y revisión de Drive */}
      {drivePreview && (
        <section className="grid gap-3 rounded-2xl border border-line bg-card/95 p-5 shadow-2xl backdrop-blur-xl" aria-label="Revisar letra para Drive">
          <h3 className="font-semibold text-[14px]">Guardar dentro de la canción</h3>
          <p className="text-[12px] text-muted">Se reemplazarán las letras de esta canción en Drive. Las demás etiquetas no cambiarán.</p>
          <pre className="nz-scroll max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-hover/70 p-3 text-[13px] border border-line font-mono">{drivePreview.changes.lyrics?.after}</pre>
          <div className="flex flex-wrap gap-2">
            <button className={`${button} bg-accent text-accent-fg border-accent font-medium hover:brightness-110`} disabled={driveBusy} onClick={() => void confirmLyrics()}>Confirmar y guardar en Drive</button>
            <button className={button} disabled={driveBusy} onClick={() => setDrivePreview(null)}>Volver a editar</button>
          </div>
        </section>
      )}

      {hasText && !editing && !searchingOnline && !drivePreview && (
        <div
          ref={textRef}
          role="region"
          aria-label="Texto de la letra"
          tabIndex={0}
          onWheel={() => setFollowing(false)}
          onTouchMove={() => setFollowing(false)}
          onPointerDown={() => setFollowing(false)}
          onKeyDown={(e) => ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key) && setFollowing(false)}
          className={cn(
            'nz-scroll nz-lyrics relative overflow-y-auto overscroll-contain py-6',
            cinema ? 'cinema-lyrics-text min-h-0 flex-1' : ['min-h-32', expanded ? 'max-h-[52vh] md:max-h-[60vh]' : 'max-h-[46vh]']
          )}
          style={textStyle}
          data-synced={(cinema && data?.synced) || undefined}
        >
          {data.synced ? (
            data.lines.map((line, i) => (
              <button
                key={`${line.time_ms}:${i}`}
                className={cn(
                  'nz-lyric-line block w-full rounded-lg px-2 py-2.5 text-inherit disabled:cursor-default',
                  cinema ? 'cinema-lyric-line' : activeTime === line.time_ms ? 'text-accent' : 'text-muted'
                )}
                style={cinema ? ({ textAlign: 'inherit', '--line-o': lineOpacity(distance(i, line.time_ms)) } as CSSProperties) : { textAlign: 'inherit' }}
                data-distance={cinema ? distance(i, line.time_ms) : undefined}
                aria-current={activeTime === line.time_ms ? 'true' : undefined}
                aria-label={`Ir a ${fmtTime(line.time_ms / 1000)}: ${line.text || 'Pausa instrumental'}`}
                disabled={!isCurrent}
                onClick={() => {
                  seek(lyricSeekTime(line.time_ms, data.offset_ms, duration))
                  setFollowing(true)
                }}
              >
                {line.words?.length && activeTime === line.time_ms ? (
                  <KaraokeLine trackId={trackId} words={line.words} offset={data.offset_ms} lineEnd={data.lines[i + 1]?.time_ms ?? Infinity} />
                ) : (
                  line.text || (cinema
                    ? <span className="nz-lyric-dots" aria-hidden><i /><i /><i /></span>
                    : <span className="text-[12px] text-muted">Pausa instrumental</span>)
                )}
              </button>
            ))
          ) : (
            <p data-testid="lyrics-text" className={cn('whitespace-pre-wrap break-words px-2', !cinema && 'leading-relaxed')}>
              {data.content}
            </p>
          )}
        </div>
      )}
      {/* Cine sin letra: estado vacío propio (no un panel técnico abierto en un rincón). */}
      {cinema && !hasText && (query.isPending ? <div className="cinema-lyrics-skeleton" aria-hidden>{[78, 92, 64, 86, 55].map((w, i) => <span key={i} style={{ width: `${w}%` }} />)}</div>
        : <div className="cinema-lyrics-empty">
          <span className="cinema-lyrics-empty-orb" aria-hidden><Mic2 size={30} /></span>
          <h3>{data?.status === 'error' || query.isError ? 'No pudimos traer la letra' : 'Esta canción aún no tiene letra'}</h3>
          <p>
            {data?.error ?? 'Búscala en proveedores de internet (LRCLIB, Unison, lrc.red, LyricsPlus), importa un archivo propio o vuelve a buscarla en Drive.'}
          </p>
          <div className="cinema-lyrics-empty-tools">{tools}</div>
        </div>)}
      {!cinema && !hasText && !query.isPending && !editing && !searchingOnline && (
        <div className="py-8 text-center text-[13px] text-muted space-y-3">
          <p>Puedes buscar la letra en proveedores compatibles de internet (LRCLIB, Unison, lrc.red, LyricsPlus) o importar un archivo propio.</p>
          <button
            type="button"
            className="rounded-full bg-accent px-4 py-1.5 text-[12px] font-semibold text-accent-fg hover:opacity-95 shadow-sm inline-flex items-center gap-1.5"
            onClick={() => setSearchingOnline(true)}
          >
            <Globe size={13} /> Buscar letra en internet
          </button>
        </div>
      )}
      {!cinema && <details className="border-t border-line pt-2 text-[12px]">
        <summary className="cursor-pointer py-1 text-muted hover:text-fg">Ajustes de letras</summary>
        <div className="mt-2 grid gap-3">
          <label className="grid gap-1 text-muted">Fuente<select aria-label="Fuente de letras" className={select} value={settings.font} disabled={!ready} onChange={(e) => update({ font: e.target.value as LyricsSettings['font'] })}><option value="sans">Sans</option><option value="serif">Serif</option><option value="mono">Monoespaciada</option></select></label>
          <label className="grid gap-1 text-muted">Tamaño · {settings.size} px<input aria-label="Tamaño de letras" type="range" min={14} max={40} step={1} value={settings.size} disabled={!ready} onChange={(e) => update({ size: Number(e.target.value) })} className="nz-range w-full" /></label>
          <label className="grid gap-1 text-muted">Alineación<select aria-label="Alineación de letras" className={select} value={settings.align} disabled={!ready} onChange={(e) => update({ align: e.target.value as LyricsSettings['align'] })}><option value="left">Izquierda</option><option value="center">Centro</option><option value="right">Derecha</option></select></label>
          <label className="flex items-center gap-2 text-muted"><input aria-label="Desplazamiento automático" type="checkbox" checked={settings.autoScroll} disabled={!ready} onChange={(e) => update({ autoScroll: e.target.checked })} className="accent-[var(--accent)]" /> Desplazamiento automático</label>
          {settingsError && <p role="alert" className="text-red-400">No se pudieron guardar o cargar los ajustes: {settingsError.message}</p>}
        </div>
      </details>}
    </section>
  )
}
