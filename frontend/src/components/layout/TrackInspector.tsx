import { useEditorStore } from '../../features/editor/store'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, AudioLines, ChevronDown, Copy, Disc3, Download, FileAudio, ListPlus, ListStart, Loader2, MoreHorizontal, Play, Sparkles } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState, type ReactNode } from 'react'
import { useMotionPolicy } from '../motion/useMotionPolicy'
import { CoverSwap } from '../motion/SongSwap'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu'
import { TrackArtwork } from '../../features/library/Artwork'
import { useAmbientColor } from '../../features/library/ambient'
import { needsMetadata, usePrioritize } from '../../features/enrichment/useAutoEnrichment'
import { useEnrichmentActions, useEnrichmentJob } from '../../features/enrichment/useEnrichment'
import { useLibraryStore } from '../../features/library/libraryStore'
import { playTracks } from '../../features/player/actions'
import { usePlayerStore } from '../../features/player/playerStore'
import { artworkUrl, fetchTrack } from '../../lib/api'
import { AVAILABILITY_LABEL, METADATA_LABEL, formatDateTime, formatDuration, formatSize } from '../../lib/format'
import { DURATION, EASE } from '../../lib/motion'
import { cn } from '../../lib/utils'
import type { TrackDetail } from '../../types/api'

/** Nezzen Track Inspector: panel de la canción SELECCIONADA (focusedTrackId), que puede no
 *  ser la que suena. Misma información y acciones que antes, reorganizadas por jerarquía:
 *  portada y cabecera musical → acciones → información musical → calidad → archivo
 *  (plegable) → estado del sistema (plegable). Sin datos inventados. */

const LOSSLESS = new Set(['flac', 'alac', 'pcm', 'wav', 'aiff'])
const pos = (n?: number | null, total?: number | null) => (n == null ? null : total ? `${n} de ${total}` : String(n))
const khz = (hz?: number | null) => (hz ? `${(hz / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} kHz` : null)
const chans = (c?: number | null) => (c ? (c === 1 ? 'Mono' : c === 2 ? 'Estéreo' : `${c} canales`) : null)

/** Insignias de calidad: solo datos reales; «Sin pérdida» solo si el códec lo garantiza. */
function qualityBadges(t: TrackDetail): { id: string; label: string; strong?: boolean }[] {
  const codec = (t.codec ?? t.extension ?? '').toLowerCase()
  const out: { id: string; label: string; strong?: boolean }[] = []
  if (t.extension) out.push({ id: 'fmt', label: t.extension.toUpperCase(), strong: true })
  if (LOSSLESS.has(codec)) out.push({ id: 'lossless', label: 'Sin pérdida', strong: true })
  if (t.bits_per_sample) out.push({ id: 'bits', label: `${t.bits_per_sample} bit` })
  const k = khz(t.sample_rate_hz)
  if (k) out.push({ id: 'khz', label: k })
  if (t.bitrate_kbps) out.push({ id: 'kbps', label: `${t.bitrate_kbps} kbps` })
  return out
}

function Section({ title, icon, children, collapsible = false, defaultOpen = true, summary }: { title: string; icon?: ReactNode; children: ReactNode; collapsible?: boolean; defaultOpen?: boolean; summary?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  const policy = useMotionPolicy()
  const head = <span className="flex min-w-0 flex-1 items-center gap-2"><span className="text-faint" aria-hidden>{icon}</span><span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-faint">{title}</span>{summary && <span className="ml-auto min-w-0 truncate text-caption text-muted">{summary}</span>}</span>
  return <section className="glass-obsidian overflow-hidden rounded-card" aria-label={title}>
    {collapsible ? (
      <button className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left transition-colors duration-[var(--motion-feedback)] hover:bg-chip" aria-expanded={open} onClick={() => setOpen(!open)}>
        {head}
        <motion.span animate={{ rotate: open ? 180 : 0 }} transition={policy.instant ? { duration: 0 } : { duration: DURATION.menu, ease: EASE.out }} className="text-faint" aria-hidden><ChevronDown size={14} /></motion.span>
      </button>
    ) : <div className="flex items-center gap-2 px-3.5 pt-2.5 pb-1">{head}</div>}
    <AnimatePresence initial={false}>
      {(!collapsible || open) && (
        <motion.div key="body" initial={policy.instant ? false : { opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: policy.instant ? 0 : 0.12 } }} transition={{ duration: policy.instant ? 0 : DURATION.menu, ease: EASE.out }}>
          <div className="px-3.5 pb-3 pt-1">{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  </section>
}

/** Fila etiqueta–valor con divisor sutil; el valor se recorta con title, sin romper el ancho. */
function Field({ label, value }: { label: string; value: ReactNode }) {
  return <div className="flex items-baseline justify-between gap-3 border-b border-line/60 py-1.5 last:border-0">
    <dt className="shrink-0 text-label text-faint">{label}</dt>
    <dd className="min-w-0 truncate text-right text-label text-fg" title={typeof value === 'string' ? value : undefined}>{value ?? <span className="text-faint">—</span>}</dd>
  </div>
}

function Tile({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 rounded-xl bg-chip px-2.5 py-2">
    <p className="text-[10px] font-medium uppercase tracking-[0.1em] text-faint">{label}</p>
    <p className="mt-0.5 truncate text-label font-semibold tabular-nums text-fg" title={value}>{value}</p>
  </div>
}

function PlayActions({ track, more }: { track: TrackDetail; more?: ReactNode }) {
  const isCurrent = usePlayerStore((s) => s.current()?.id === track.id)
  const policy = useMotionPolicy()
  const tap = policy.instant || policy.lite ? undefined : { scale: 0.96 }
  const secondary = 'flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-chip px-2.5 py-2 text-label text-fg transition-colors duration-[var(--motion-feedback)] hover:border-line-strong hover:bg-chip-strong'
  return <div className="flex flex-col gap-2" role="group" aria-label="Reproducción">
    <motion.button whileTap={tap} className="nz-btn-primary flex h-10 w-full items-center justify-center gap-2 text-[13px]" onClick={() => playTracks('now', [track])} title="Reproducir ahora">
      <Play size={15} fill="currentColor" /> {isCurrent ? 'Reproducir de nuevo' : 'Reproducir ahora'}
    </motion.button>
    <div className="flex gap-2">
      <motion.button whileTap={tap} className={secondary} onClick={() => playTracks('next', [track])} title="Reproducir a continuación"><ListStart size={14} /> A continuación</motion.button>
      <motion.button whileTap={tap} className={secondary} onClick={() => playTracks('end', [track])} title="Añadir al final de la cola"><ListPlus size={14} /> A la cola</motion.button>
      {more}
    </div>
  </div>
}

function TrackDetails({ id }: { id: string }) {
  const { data: t, isPending, error } = useQuery({ queryKey: ['track', id], queryFn: ({ signal }) => fetchTrack(id, signal) })
  const { start } = useEnrichmentActions()
  const job = useEnrichmentJob().data
  const busy = job?.status === 'running'
  const processing = busy && job?.current === t?.filename
  const playingThis = usePlayerStore((s) => s.current()?.id === id)
  const policy = useMotionPolicy()
  usePrioritize(t && needsMetadata(t) ? [t.id] : [], { delay: 0 })
  useAmbientColor(t ? artworkUrl(t, 'thumb') : null)
  // Esqueleto con las mismas proporciones: sin saltos de layout al cargar.
  if (isPending) return <div className="flex flex-col gap-4" aria-busy><div className="nz-skel aspect-square w-full rounded-2xl" /><div className="nz-skel h-5 w-3/4 rounded-full" /><div className="nz-skel h-3.5 w-1/2 rounded-full" /></div>
  if (error || !t) return <p className="text-muted">No se pudo cargar la canción.</p>
  const enriched = t.enrichment_state === 'enriched'
  const badges = qualityBadges(t)
  const subline = [t.album, t.year, t.duration_ms != null ? formatDuration(t.duration_ms) : null].filter(Boolean).join(' · ')
  const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => {})
  const fade = policy.instant ? { initial: false as const } : { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, transition: { duration: DURATION.view, ease: EASE.out } }
  const thumb = artworkUrl(t, 'thumb')
  return <div className="flex flex-col gap-3">
    <button className="nz-btn-secondary rounded-full px-3 py-2 text-[12px]" onClick={() => useEditorStore.getState().open(t)}>Editar canción…</button>
    <section aria-label="Canción" className="glass-obsidian relative isolate overflow-hidden rounded-card p-3.5">
    {/* Fondo: la propia portada muy desenfocada (filtro estático) + velo; color de la canción. */}
    {thumb && <img src={thumb} alt="" aria-hidden className="pointer-events-none absolute inset-0 -z-10 size-full scale-125 object-cover opacity-45 blur-2xl saturate-150 [[data-theme=contrast]_&]:hidden" />}
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-linear-to-b from-transparent via-content/60 to-content" />
    <div className="relative mx-auto w-full max-w-[260px]">
      <CoverSwap id={t.id} version={t.artwork_hash ?? 'none'} className="aspect-square w-full">
        <TrackArtwork track={t} variant="large" size={268} className="nz-art-frame !size-full aspect-square rounded-2xl object-cover shadow-[0_24px_50px_-24px_rgb(0_0_0/0.8)]" />
      </CoverSwap>
      {playingThis && <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-white backdrop-blur-[2px]"><AudioLines size={12} aria-hidden /> Sonando</span>}
    </div>

    {/* Encabezado musical: el título manda; el resto, secundario. Solo se anima al cambiar de canción. */}
    <motion.div key={t.id} {...fade} className="min-w-0">
      <h2 className="mt-3.5 text-center font-display text-[19px] font-semibold leading-tight tracking-[-0.015em] [overflow-wrap:anywhere] line-clamp-3" title={t.title}>{t.title}</h2>
      <p className="mt-1 truncate text-center text-[13px] font-medium text-accent" title={t.artist ?? undefined}>{t.artist ?? 'Artista desconocido'}</p>
      {subline && <p className="mt-0.5 truncate text-center text-label text-muted" title={subline}>{subline}</p>}
      {badges.length > 0 && <ul className="mt-2.5 flex flex-wrap justify-center gap-1.5" aria-label="Calidad de audio">
        {badges.map((b, i) => <motion.li key={b.id} initial={policy.instant ? false : { opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: policy.instant ? 0 : DURATION.menu, delay: policy.instant ? 0 : 0.04 * i }}
          className={cn('rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums tracking-wide', b.strong ? 'bg-accent-soft text-accent' : 'bg-chip text-muted')}>{b.label}</motion.li>)}
      </ul>}
      {!t.title_is_provisional && t.provisional_title && t.provisional_title !== t.title && (
        <p className="mt-2 flex flex-wrap items-center gap-1 text-caption text-faint" aria-label="Cambio de título">
          <span className="line-through">{t.provisional_title}</span> <ArrowRight size={11} /> <span className="text-emerald-400">título de las etiquetas</span>
        </p>
      )}
      {t.title_is_provisional && <p className="mt-2 rounded-lg bg-amber-400/10 px-2 py-1 text-caption text-amber-500">{enriched ? 'El archivo no tiene etiqueta de título: se muestra el nombre de archivo.' : 'Título provisional tomado del nombre de archivo.'}</p>}
      {t.enrichment_state === 'error' && t.metadata_error && <p className="mt-2 rounded-lg bg-red-500/10 px-2 py-1 text-caption text-red-400">{t.metadata_error}</p>}
      {t.enrichment_state === 'needs_authorization' && t.metadata_error && <p className="mt-2 rounded-lg bg-sky-500/10 px-2 py-1 text-caption text-sky-300">{t.metadata_error}</p>}
    </motion.div>

    {t.availability === 'available' && <div className="mt-3.5"><PlayActions track={t} more={
      <DropdownMenu>
        <DropdownMenuTrigger className="nz-ctl size-[38px] shrink-0 border border-line" aria-label="Más acciones" title="Más acciones"><MoreHorizontal size={17} /></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuItem onSelect={() => copy(t.path)}><span className="flex items-center gap-2"><Copy size={14} /> Copiar ruta</span></DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy(t.filename)}><span className="flex items-center gap-2"><FileAudio size={14} /> Copiar nombre de archivo</span></DropdownMenuItem>
          {t.enrichment_state === 'needs_authorization' && <DropdownMenuItem disabled={busy} onSelect={() => start.mutate({ track_ids: [t.id], allow_large: true })}><span className="flex items-center gap-2"><Download size={14} /> Autorizar lectura ({formatSize(t.size_bytes)})</span></DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    } /></div>}
    </section>
    {start.error && <p className="text-caption text-red-400">{start.error.message}</p>}

    <Section title="Información musical" icon={<Disc3 size={13} />}>
      <dl>
        <Field label="Álbum" value={t.album} />
        <Field label="Artista del álbum" value={t.album_artist} />
        <Field label="Pista" value={pos(t.track_number, t.track_total)} />
        <Field label="Disco" value={pos(t.disc_number, t.disc_total)} />
        <Field label="Género" value={t.genre} />
        <Field label="Año" value={t.year} />
      </dl>
    </Section>

    <Section title="Calidad de audio" icon={<AudioLines size={13} />}>
      <div className="grid grid-cols-2 gap-1.5 @[320px]:grid-cols-3">
        <Tile label="Formato" value={[t.extension.toUpperCase(), t.codec && t.codec.toUpperCase() !== t.extension.toUpperCase() ? t.codec.toUpperCase() : null].filter(Boolean).join(' · ')} />
        {t.duration_ms != null && <Tile label="Duración" value={formatDuration(t.duration_ms)} />}
        {t.bitrate_kbps ? <Tile label="Bitrate" value={`${t.bitrate_kbps} kbps`} /> : null}
        {khz(t.sample_rate_hz) && <Tile label="Frecuencia" value={khz(t.sample_rate_hz)!} />}
        {t.bits_per_sample ? <Tile label="Profundidad" value={`${t.bits_per_sample} bit`} /> : null}
        {chans(t.channels) && <Tile label="Canales" value={chans(t.channels)!} />}
      </div>
      {LOSSLESS.has((t.codec ?? '').toLowerCase()) && <p className="mt-2 text-caption text-muted">Formato sin pérdida: el audio no se recomprime.</p>}
    </Section>

    <Section title="Archivo" icon={<FileAudio size={13} />} collapsible defaultOpen={false} summary={formatSize(t.size_bytes)}>
      <dl>
        <Field label="Nombre" value={t.filename} />
        <Field label="Tamaño" value={formatSize(t.size_bytes)} />
        <Field label="Modificado" value={formatDateTime(t.modified_utc)} />
        <Field label="Estado" value={AVAILABILITY_LABEL[t.availability]} />
        <Field label="Metadatos" value={METADATA_LABEL[t.enrichment_state]} />
        {t.enriched_utc && <Field label="Leídos" value={`${formatDateTime(t.enriched_utc)} · ${formatSize(t.metadata_bytes_read)}`} />}
        <Field label="Carpeta" value={t.folder_name} />
      </dl>
      <p className="mt-2 break-all rounded-lg bg-chip p-2 text-caption text-faint" title="Ruta en Google Drive">{t.path}</p>
    </Section>

    {/* Etiquetas: estado y relectura siempre visibles (diagnóstico de metadatos). */}
    {t.availability === 'available' && (
      <div className="glass-obsidian flex flex-wrap items-center justify-between gap-2 rounded-card px-3.5 py-2.5">
        <span className="text-caption text-faint">Etiquetas: {METADATA_LABEL[t.enrichment_state]}</span>
        <div className="flex flex-wrap gap-1.5">
          <button className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-caption text-muted transition-colors hover:bg-chip hover:text-fg disabled:opacity-50" disabled={busy} onClick={() => start.mutate({ track_ids: [t.id], force: enriched })}>
            {processing ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
            {enriched ? 'Volver a leer etiquetas' : 'Obtener información'}
          </button>
          {t.enrichment_state === 'needs_authorization' && (
            <button className="flex items-center gap-1.5 rounded-full bg-sky-500/80 px-3 py-1 text-caption font-medium text-white hover:bg-sky-500 disabled:opacity-50" disabled={busy} onClick={() => start.mutate({ track_ids: [t.id], allow_large: true })}>
              <Download size={12} /> Autorizar descarga ({formatSize(t.size_bytes)})
            </button>
          )}
        </div>
      </div>
    )}
  </div>
}

function ResetAmbient() {
  useAmbientColor(null)
  return null
}

/** Contenido de detalles (panel lateral en escritorio y drawer en pantallas estrechas). */
export function DetailsContent(_props: { showHealth?: boolean }) {
  const focused = useLibraryStore((s) => s.focusedTrackId)
  return (
    <div className="flex flex-col gap-3">
      {focused ? <TrackDetails id={focused} /> : (
        <>
          <ResetAmbient />
          <section className="glass-obsidian flex flex-col items-center gap-3 rounded-card px-3.5 py-8 text-center">
            <span className="nz-state-orb" aria-hidden><Disc3 size={26} strokeWidth={1.5} /></span>
            <div>
              <p className="font-medium">Sin canción seleccionada</p>
              <p className="text-label text-faint">Selecciona una canción para ver sus detalles.</p>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
