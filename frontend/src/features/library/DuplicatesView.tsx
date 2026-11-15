import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { CopyCheck, Crosshair, EyeOff, Info, Layers, Loader2, Play, ShieldCheck, Sparkles } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { Segmented } from '../../components/ui/controls'
import { useMotionPolicy } from '../../components/motion/useMotionPolicy'
import { dismissDuplicate, fetchDuplicates, restoreDuplicates } from '../../lib/api'
import { formatCount, formatDuration, formatSize } from '../../lib/format'
import { DURATION, EASE } from '../../lib/motion'
import { cn } from '../../lib/utils'
import type { DuplicateGroup, DuplicateKind, DuplicateTrack } from '../../types/api'
import { useSettingsStore } from '../settings/useSettingsStore'
import { playTracks } from '../player/actions'
import { useUiStore } from '../player/uiStore'
import { TrackArtwork } from './Artwork'
import { LibraryState } from './LibraryState'
import { useLibraryStore } from './libraryStore'
import './library.css'

const PAGE = 30
const LOSSLESS = new Set(['flac', 'alac', 'pcm', 'wav', 'aiff'])

/** Puntuación de calidad con datos reales: sin pérdida > bitrate > frecuencia > bits. */
const quality = (t: DuplicateTrack) => (LOSSLESS.has((t.codec ?? t.extension ?? '').toLowerCase()) ? 1e7 : 0) + (t.bitrate_kbps ?? 0) * 1000 + (t.sample_rate_hz ?? 0) / 100 + (t.bits_per_sample ?? 0)
function bestOf(g: DuplicateGroup): string | null {
  const scores = g.tracks.map(quality)
  const max = Math.max(...scores)
  // Solo se marca si hay una diferencia real (en idénticos todas valen lo mismo).
  return scores.filter((s) => s === max).length === 1 ? g.tracks[scores.indexOf(max)].id : null
}
const tech = (t: DuplicateTrack) => [t.extension?.toUpperCase(), t.bitrate_kbps ? `${t.bitrate_kbps} kbps` : null, t.sample_rate_hz ? `${(t.sample_rate_hz / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} kHz` : null, t.bits_per_sample ? `${t.bits_per_sample} bit` : null].filter(Boolean).join(' · ')

/** Posibles duplicados: vista de SOLO LECTURA. Nezzen nunca borra ni fusiona canciones;
 *  aquí se comparan las copias y se puede reproducir, localizar o abrir los detalles. */
export function DuplicatesView({ onLocate }: { onLocate: () => void }) {
  const [kind, setKind] = useState<DuplicateKind>('exact')
  const q = useInfiniteQuery({
    queryKey: ['duplicates', kind],
    queryFn: ({ pageParam, signal }) => fetchDuplicates(kind, pageParam, PAGE, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.offset + last.items.length < last.total ? last.offset + last.items.length : undefined),
    staleTime: 30_000,
  })
  const counts = q.data?.pages[0]?.counts
  const qc = useQueryClient()
  // Tras descartar o restaurar: lista, recuento del lateral y la otra pestaña, al momento.
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['duplicates'] }), qc.invalidateQueries({ queryKey: ['duplicates-count'] })])
  const dismiss = useMutation({ mutationFn: (ids: string[]) => dismissDuplicate(ids), onSuccess: refresh })
  const restore = useMutation({ mutationFn: restoreDuplicates, onSuccess: refresh })
  // El lateral se alinea con lo que se ve aquí (sin esperar a su propia recarga).
  useEffect(() => { if (counts) qc.setQueryData(['duplicates-count'], q.data?.pages[0]) }, [counts, qc, q.data])
  const groups = q.data?.pages.flatMap((p) => p.items) ?? []
  const total = q.data?.pages[0]?.total ?? 0

  return <section className="flex h-full min-h-0 flex-col" aria-label="Posibles duplicados">
    <header className="nz-lib-header aurora-halo flex flex-wrap items-end justify-between gap-x-4 gap-y-3 px-4 pb-3 pt-5 sm:px-6">
      <div className="min-w-0">
        <p className="nz-eyebrow">Biblioteca · revisión</p>
        <h1 className="nz-lib-title">Posibles duplicados</h1>
        <p className="mt-0.5 text-label text-muted" aria-live="polite">
          {q.isPending ? 'Analizando tu biblioteca…' : counts ? `${formatCount(counts.exact, 'grupo idéntico', 'grupos idénticos')} · ${formatCount(counts.probable, 'probable', 'probables')}` : ''}
        </p>
      </div>
      <div className="w-full max-w-xs">
        <Segmented label="Tipo de duplicado" value={kind} onChange={setKind} options={[
          { id: 'exact', label: `Idénticos${counts ? ` (${counts.exact})` : ''}` },
          { id: 'probable', label: `Probables${counts ? ` (${counts.probable})` : ''}` },
        ]} />
      </div>
    </header>
    <div className="nz-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-6 sm:px-6">
      <p className="mb-3 flex items-start gap-2 rounded-xl bg-chip px-3 py-2 text-caption text-muted">
        <Info size={13} className="mt-px shrink-0" aria-hidden />
        {kind === 'exact'
          ? 'Mismo archivo (MD5 idéntico de Google Drive) en varias ubicaciones. Es seguro que son iguales.'
          : 'Mismo título y artista con duración parecida (±3 s); pueden ser versiones distintas (remasterizada, otro formato). Revísalas antes de decidir.'}
        {' '}Nezzen no borra ni modifica archivos: si quieres eliminar una copia, hazlo en Google Drive. Si un grupo no es un duplicado real, márcalo con «No es duplicado».
      </p>
      {!!counts?.dismissed && <p className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1 text-caption text-faint">
        <span>{formatCount(counts.dismissed, 'grupo marcado', 'grupos marcados')} como «no es duplicado» (ocultos).</span>
        <button className="nz-btn-ghost h-7 px-3 text-caption" disabled={restore.isPending} onClick={() => restore.mutate()}>Volver a mostrarlos</button>
      </p>}
      {q.isError ? <LibraryState tone="error" icon={<CopyCheck size={26} />} title="No se pudieron buscar duplicados" text={(q.error as Error).message} action={{ label: 'Reintentar', onClick: () => void q.refetch() }} />
        : q.isPending ? <div className="grid gap-3" aria-busy>{[0, 1, 2].map((i) => <div key={i} className="nz-skel h-40 rounded-card" />)}</div>
        : total === 0 ? <LibraryState icon={<ShieldCheck size={26} />} title={kind === 'exact' ? 'Sin archivos repetidos' : 'Sin coincidencias probables'} text={kind === 'exact' ? 'No hay dos archivos con el mismo contenido en tu biblioteca.' : 'No hay canciones con el mismo título, artista y duración parecida.'} />
        : <>
          <ul className="grid gap-3" aria-label={kind === 'exact' ? 'Grupos de duplicados idénticos' : 'Grupos de duplicados probables'}>
            <AnimatePresence initial={false}>
              {groups.map((g, i) => <GroupCard key={g.id} group={g} index={i} onLocate={onLocate} onDismiss={() => dismiss.mutate(g.tracks.map((t) => t.id))} dismissing={dismiss.isPending && dismiss.variables?.join() === g.tracks.map((t) => t.id).join()} />)}
            </AnimatePresence>
          </ul>
          {q.hasNextPage && <div className="mt-4 flex justify-center">
            <button className="nz-btn-ghost flex items-center gap-2" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
              {q.isFetchingNextPage && <Loader2 size={14} className="animate-spin" />} Cargar más ({groups.length} de {total})
            </button>
          </div>}
        </>}
    </div>
  </section>
}

function GroupCard({ group: g, index, onLocate, onDismiss, dismissing }: { group: DuplicateGroup; index: number; onLocate: () => void; onDismiss: () => void; dismissing: boolean }) {
  const policy = useMotionPolicy()
  const best = bestOf(g)
  const lead = g.tracks[0]
  return <motion.li initial={policy.instant ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: policy.instant ? 0 : DURATION.view, ease: EASE.out, delay: policy.instant ? 0 : Math.min(index, 8) * 0.03 }}
    exit={policy.instant ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, height: 0, marginBottom: -12, transition: { duration: 0.25 } }}
    className="glass-obsidian overflow-hidden rounded-card" aria-label={`${lead?.title ?? 'Grupo'}: ${g.tracks.length} copias`}>
    <div className="flex items-center gap-3 border-b border-line/60 px-4 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent" aria-hidden><Layers size={16} /></span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold" title={lead?.title}>{lead?.title}</p>
        <p className="truncate text-caption text-muted">{lead?.artist ?? 'Artista desconocido'} · {g.reason}</p>
      </div>
      <span className="shrink-0 rounded-full bg-chip px-2.5 py-0.5 text-caption font-semibold tabular-nums text-muted max-sm:hidden">{g.tracks.length} copias</span>
      <button className="flex shrink-0 items-center gap-1.5 rounded-full border border-line px-3 py-1 text-caption text-muted transition-colors hover:border-line-strong hover:bg-chip hover:text-fg disabled:opacity-50" disabled={dismissing} onClick={onDismiss} title="Ocultar este grupo: no son la misma canción">
        <EyeOff size={13} aria-hidden /> No es duplicado
      </button>
    </div>
    <ol className="divide-y divide-line/50">
      {g.tracks.map((t) => <CopyRow key={t.id} track={t} best={t.id === best} onLocate={onLocate} />)}
    </ol>
  </motion.li>
}

function CopyRow({ track: t, best, onLocate }: { track: DuplicateTrack; best: boolean; onLocate: () => void }) {
  const locate = () => {
    onLocate()
    useLibraryStore.getState().focusTrack(t.id)
    useLibraryStore.getState().requestLocate(t.id)
  }
  const details = () => {
    useLibraryStore.getState().focusTrack(t.id)
    const st = useSettingsStore.getState()
    if (!st.rightPanelOpen) st.toggleRightPanel()
    useUiStore.getState().setRightTab('details')
  }
  const btn = 'grid size-8 shrink-0 place-items-center rounded-full text-muted transition-colors duration-[var(--motion-feedback)] hover:bg-chip-strong hover:text-fg'
  return <li className={cn('group flex items-center gap-3 px-4 py-2.5', best && 'bg-linear-to-r from-accent-soft/60 to-transparent')}>
    <TrackArtwork track={t} size={40} className="nz-art-frame rounded-lg" />
    <button className="min-w-0 flex-1 text-left" onClick={details} title="Ver detalles">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="max-w-full truncate text-[13px] font-medium">{t.title}</span>
        {best && <span className="inline-flex shrink-0 items-center gap-1 rounded bg-accent-soft px-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-accent"><Sparkles size={10} aria-hidden /> Mejor calidad</span>}
      </span>
      <span className="mt-0.5 block truncate text-caption text-muted" title={t.path}>{t.folder_name ? `${t.folder_name} · ` : ''}{t.path}</span>
      <span className="mt-0.5 block truncate text-caption tabular-nums text-faint">{[tech(t), t.duration_ms != null ? formatDuration(t.duration_ms) : null, formatSize(t.size_bytes)].filter(Boolean).join(' · ')}</span>
    </button>
    <span className="flex shrink-0 items-center gap-0.5">
      <button className={btn} onClick={() => playTracks('now', [t])} aria-label={`Reproducir ${t.title} (${t.path})`} title="Reproducir"><Play size={14} /></button>
      <button className={btn} onClick={locate} aria-label={`Localizar ${t.title} en la tabla (${t.path})`} title="Localizar en la tabla"><Crosshair size={14} /></button>
    </span>
  </li>
}
