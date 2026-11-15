import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { AUTO_KEY } from './useAutoEnrichment'
import { AlertTriangle, CheckCircle2, Download, Library, Pause, Play, Sparkles, X } from 'lucide-react'
import { Switch } from '../../components/ui/controls'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../../components/ui/dropdown-menu'
import { fetchAutoEstimate, fetchNeedsAuthorization, startCompleteLibrary } from '../../lib/api'
import { formatSize } from '../../lib/format'
import { cn } from '../../lib/utils'
import type { AutoStatus, EnrichJob } from '../../types/api'
import { useAutoActions, useAutoStatus } from './useAutoEnrichment'
import { useEnrichmentActions, useEnrichmentJob } from './useEnrichment'

const JOB_STATUS: Record<string, string> = { running: 'Obteniendo información', completed: 'Información obtenida', cancelled: 'Cancelado', failed: 'Detenido' }
const AUTO_STATE: Record<AutoStatus['state'], string> = {
  idle: 'Al día',
  running: 'Leyendo metadatos',
  paused: 'En pausa',
  backoff: 'Esperando a Google',
  disabled: 'Automático desactivado',
}
const PAUSE_REASON: Record<string, string> = {
  user: 'Pausado por ti.',
  budget: 'Límite de transferencia en segundo plano alcanzado. Lo que ves y lo nuevo se sigue leyendo.',
  auth: 'La autorización de Google caducó o se revocó.',
}

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="rounded-lg border border-line bg-hover px-2.5 py-1.5">
      <dt className="text-[10px] uppercase tracking-wider text-faint">{label}</dt>
      <dd className={cn('text-[15px] font-semibold tabular-nums text-fg', tone)}>{value}</dd>
    </div>
  )
}

export function EnrichmentIndicator() {
  const { data: auto } = useAutoStatus()
  const { data: job } = useEnrichmentJob()
  const jobRunning = job?.status === 'running'
  const autoRunning = auto?.state === 'running'
  const jobAttention = !!job && (job.failed > 0 || job.needs_authorization.length > 0 || job.status === 'failed')
  const autoAttention = !!auto && (auto.state === 'backoff' || auto.pause_reason === 'budget' || auto.pause_reason === 'auth')
  const busy = jobRunning || autoRunning
  const pending = auto ? auto.counts.pending : 0
  if (!auto && !job) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          'flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-muted transition-colors hover:bg-hover hover:text-fg data-[state=open]:bg-hover',
          busy && 'text-accent',
          !busy && (jobAttention || autoAttention) && 'text-amber-500',
        )}
        aria-label="Estado del enriquecimiento"
      >
        {busy ? <Sparkles size={14} className="animate-pulse" /> : jobAttention || autoAttention ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
        <span className="hidden tabular-nums lg:inline">
          {jobRunning && job
            ? `${job.done}/${job.total}`
            : auto && pending > 0 && (auto.state === 'running' || auto.state === 'idle')
              ? `${pending.toLocaleString('es')} sin metadatos`
              : auto
                ? AUTO_STATE[auto.state]
                : JOB_STATUS[job!.status]}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(92vw,340px)] p-3">
        {auto && <AutoSection auto={auto} />}
        {job && <JobSection job={job} />}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AutoSection({ auto }: { auto: AutoStatus }) {
  const { action, settings } = useAutoActions()
  const c = auto.counts
  const total = c.pending + c.enriched + c.error + c.needs_authorization
  const pct = total ? Math.round((c.enriched / total) * 100) : 100
  const queued = auto.queued.high + auto.queued.medium + auto.queued.low
  const budgetPct = Math.min(100, Math.round(((auto.session.budget - auto.session.budget_left) / Math.max(1, auto.session.budget)) * 100))
  return (
    <section aria-label="Metadatos automáticos">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold">Metadatos y portadas</p>
        <span className={cn('rounded-full px-2 py-0.5 text-[11px]', auto.state === 'running' ? 'bg-accent-soft text-accent' : 'bg-hover text-muted')}>
          {auto.state === 'idle' && c.pending > 0 ? 'En reposo' : AUTO_STATE[auto.state]}
        </span>
      </div>
      <div className="my-2 h-1.5 overflow-hidden rounded-full bg-hover" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Progreso de la biblioteca">
        <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </div>
      <dl className="grid grid-cols-2 gap-1.5">
        <Stat label="Enriquecidas" value={c.enriched.toLocaleString('es')} />
        <Stat label="Pendientes" value={c.pending.toLocaleString('es')} />
        <Stat label="Con error" value={c.error.toLocaleString('es')} tone={c.error ? 'text-red-400' : undefined} />
        <Stat label="Requieren permiso" value={c.needs_authorization.toLocaleString('es')} tone={c.needs_authorization ? 'text-sky-400' : undefined} />
      </dl>
      <div className="mt-2 text-[11px] text-muted">
        <div className="flex justify-between">
          <span>Transferido en esta sesión</span>
          {/* Tramo actual del límite (tras «Continuar» empieza uno nuevo) y total de la sesión. */}
          <span className="tabular-nums text-fg">{auto.complete ? `${formatSize(auto.session.bytes)} · sin límite de sesión` : `${formatSize(auto.session.budget - auto.session.budget_left)} de ${formatSize(auto.session.budget)}${auto.session.bytes > auto.session.budget ? ` · ${formatSize(auto.session.bytes)} en total` : ''}`}</span>
        </div>
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-hover" aria-hidden>
          <div className={cn('h-full rounded-full', budgetPct >= 100 ? 'bg-amber-500' : 'bg-fg/40')} style={{ width: `${budgetPct}%` }} />
        </div>
        {queued > 0 && (
          <p className="mt-1.5">
            En cola: {auto.queued.high > 0 && <>{auto.queued.high} visibles · </>}
            {auto.queued.medium > 0 && <>{auto.queued.medium} recientes · </>}
            {auto.queued.low.toLocaleString('es')} en segundo plano
          </p>
        )}
        {auto.active.length > 0 && <p className="mt-1 truncate" title={auto.active.join(', ')}>Leyendo {auto.active.length === 1 ? 'una canción' : `${auto.active.length} canciones`}…</p>}
      </div>
      {(auto.pause_reason || auto.message) && (
        <p className={cn('mt-2 rounded-lg px-2 py-1.5 text-[11px]', auto.pause_reason === 'auth' ? 'bg-red-500/10 text-red-400' : 'bg-amber-500/10 text-amber-500')}>
          {auto.pause_reason ? PAUSE_REASON[auto.pause_reason] : auto.message}
        </p>
      )}
      {auto.enabled && (
        <div className="mt-2 flex gap-2">
          {auto.state === 'paused' ? (
            <button className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-accent py-1.5 text-[12px] font-medium text-accent-fg hover:brightness-110" onClick={() => action.mutate('resume')}>
              <Play size={13} /> {auto.pause_reason === 'budget' ? 'Continuar (nuevo límite)' : 'Reanudar'}
            </button>
          ) : (
            <button className="flex flex-1 items-center justify-center gap-1.5 rounded-full border border-line py-1.5 text-[12px] hover:bg-hover" onClick={() => action.mutate('pause')}>
              <Pause size={13} /> Pausar
            </button>
          )}
          <button
            className="flex items-center justify-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-[12px] hover:bg-hover disabled:opacity-40"
            onClick={() => action.mutate('cancel')}
            disabled={queued === 0 && auto.active.length === 0}
            aria-label="Cancelar cola automática"
          >
            <X size={13} /> Vaciar cola
          </button>
        </div>
      )}
      <div className="mt-2 border-t border-line pt-2">
        <Switch
          checked={auto.enabled}
          disabled={!auto.available}
          onChange={(v) => settings.mutate({ enabled: v })}
          label="Enriquecimiento automático"
          description="Lee etiquetas y portadas de lo que ves y de lo nuevo, solo con lecturas parciales."
        />
        <Switch
          checked={auto.background}
          disabled={!auto.enabled}
          onChange={(v) => settings.mutate({ background: v })}
          label="Completar el resto en segundo plano"
          description={`Hasta ${formatSize(auto.session.budget)} por sesión para canciones antiguas. Lo nuevo y lo que ves no tiene límite.`}
        />
        {auto.auto_full && (
          <Switch
            checked={auto.auto_full.enabled}
            disabled={!auto.enabled}
            onChange={(v) => settings.mutate({ auto_full: v })}
            label="Descargar completos automáticamente"
            description={`Solo archivos que lo exijan, hasta ${auto.auto_full.max_mb} MB cada uno y ${auto.auto_full.session_mb} MB por sesión. Desactivado por defecto.`}
          />
        )}
      </div>
      {auto.enabled && c.pending > 0 && <CompleteLibrary auto={auto} />}
      {c.needs_authorization > 0 && <NeedsAuthorization count={c.needs_authorization} bytes={auto.needs_authorization_bytes} />}
    </section>
  )
}

function NeedsAuthorization({ count, bytes }: { count: number; bytes: number }) {
  const { start } = useEnrichmentActions()
  const list = useQuery({ queryKey: ['needs-authorization', count], queryFn: ({ signal }) => fetchNeedsAuthorization(signal), enabled: false })
  const allowed = list.data?.items.filter((x) => x.size_bytes <= list.data!.max_full_download) ?? []
  const allowedBytes = allowed.reduce((a, x) => a + x.size_bytes, 0)
  return (
    <div className="mt-2 rounded-lg border border-sky-500/30 bg-sky-500/10 p-2 text-[11px] text-sky-300">
      <p>
        {count} {count === 1 ? 'archivo necesita' : 'archivos necesitan'} descargarse completos para leer sus etiquetas ({formatSize(bytes)}). Nada se descarga sin tu permiso.
      </p>
      {!list.data ? (
        <button className="mt-1.5 w-full rounded-full border border-sky-400/40 py-1 hover:bg-sky-500/15" onClick={() => void list.refetch()} disabled={list.isFetching}>
          Revisar archivos…
        </button>
      ) : (
        <>
          <ul className="mt-1.5 max-h-24 overflow-y-auto text-sky-200/90">
            {list.data.items.slice(0, 30).map((x) => (
              <li key={x.id} className="flex justify-between gap-2">
                <span className="truncate" title={x.reason}>{x.title}</span>
                <span className="shrink-0 tabular-nums">{formatSize(x.size_bytes)}</span>
              </li>
            ))}
          </ul>
          {allowed.length > 0 && (
            <button
              className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-full bg-sky-500/80 py-1 font-medium text-white hover:bg-sky-500"
              onClick={() => start.mutate({ track_ids: allowed.slice(0, 1000).map((x) => x.id), allow_large: true })}
            >
              <Download size={12} /> Autorizar {allowed.length} {allowed.length === 1 ? 'descarga' : 'descargas'} ({formatSize(allowedBytes)})
            </button>
          )}
          {allowed.length < list.data.items.length && <p className="mt-1 text-sky-200/70">Los que superan {formatSize(list.data.max_full_download)} quedan excluidos por el límite configurado.</p>}
        </>
      )}
    </div>
  )
}

function JobSection({ job }: { job: EnrichJob }) {
  const { start, cancel } = useEnrichmentActions()
  const running = job.status === 'running'
  const pendingAuth = job.needs_authorization
  const pct = job.total ? Math.round((job.done / job.total) * 100) : 0
  const authBytes = pendingAuth.reduce((a, x) => a + x.size_bytes, 0)
  return (
    <section aria-label="Trabajo manual" className="mt-3 border-t border-line pt-3 first:mt-0 first:border-0 first:pt-0">
      <p className="font-semibold">{JOB_STATUS[job.status]} <span className="font-normal text-faint">· a petición</span></p>
      <div className="my-2 h-1.5 overflow-hidden rounded-full bg-hover" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Progreso">
        <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      {running && job.current && <p className="mb-2 truncate text-[12px] text-muted" title={job.current}>{job.current}</p>}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] text-muted">
        <dt>Actualizadas</dt><dd className="text-right tabular-nums text-fg">{job.enriched}</dd>
        <dt>Sin cambios</dt><dd className="text-right tabular-nums text-fg">{job.skipped}</dd>
        <dt>Con error</dt><dd className="text-right tabular-nums text-fg">{job.failed}</dd>
        <dt>Leído de Drive</dt><dd className="text-right tabular-nums text-fg">{formatSize(job.bytes_read)}</dd>
      </dl>
      {job.message && <p className="mt-2 text-[12px] text-amber-500">{job.message}</p>}
      {job.errors.length > 0 && (
        <div className="mt-2 max-h-24 overflow-y-auto rounded-md border border-red-500/30 bg-red-500/10 p-2 text-[11px] text-red-400">
          {job.errors.slice(0, 5).map((e) => <p key={e.id} className="truncate" title={e.error}>{e.title}: {e.error}</p>)}
        </div>
      )}
      {pendingAuth.length > 0 && !running && (
        <div className="mt-2 rounded-md border border-sky-500/30 bg-sky-500/10 p-2 text-[11px] text-sky-300">
          <p className="mb-1">{pendingAuth.length} {pendingAuth.length === 1 ? 'archivo necesita' : 'archivos necesitan'} descargarse completos para leer sus etiquetas ({formatSize(authBytes)}).</p>
          <p className="mb-2 truncate text-sky-200/80" title={pendingAuth[0].reason}>{pendingAuth[0].reason}</p>
          <button
            className="flex w-full items-center justify-center gap-1.5 rounded-full bg-sky-500/80 py-1 font-medium text-white hover:bg-sky-500"
            onClick={() => start.mutate({ track_ids: pendingAuth.map((x) => x.id), allow_large: true })}
          >
            <Download size={12} /> Autorizar descarga de {formatSize(authBytes)}
          </button>
        </div>
      )}
      {running && (
        <button className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full border border-line py-1.5 text-[12px] hover:bg-hover" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
          <X size={13} /> Cancelar
        </button>
      )}
    </section>
  )
}

/** «Completar metadatos de toda mi biblioteca»: estimación y confirmación explícita. */
function CompleteLibrary({ auto }: { auto: AutoStatus }) {
  const qc = useQueryClient()
  const [asking, setAsking] = useState(false)
  const estimate = useQuery({ queryKey: ['auto-estimate'], queryFn: ({ signal }) => fetchAutoEstimate(signal), enabled: asking, staleTime: 0 })
  const start = useMutation({
    mutationFn: startCompleteLibrary,
    onSuccess: (s) => {
      qc.setQueryData<AutoStatus>(AUTO_KEY, (old) => ({ ...s, cursor: old?.cursor ?? s.cursor, updated_ids: [] }))
      setAsking(false)
    },
  })
  if (auto.complete) {
    return (
      <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-accent/30 bg-accent-soft px-2 py-1.5 text-[11px] text-fg">
        <Library size={13} className="mt-px shrink-0 text-accent" />
        Completando toda la biblioteca por lotes. Puedes pausar o vaciar la cola en cualquier momento; el progreso se guarda.
      </p>
    )
  }
  if (!asking) {
    return (
      <button className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-full border border-line py-1.5 text-[12px] hover:bg-hover" onClick={() => setAsking(true)}>
        <Library size={13} /> Completar metadatos de toda mi biblioteca…
      </button>
    )
  }
  const e = estimate.data
  return (
    <div className="mt-2 rounded-lg border border-line bg-hover p-2.5 text-[11px]" role="group" aria-label="Confirmar completar biblioteca">
      {!e ? (
        <p className="text-muted">Calculando estimación…</p>
      ) : (
        <>
          <p className="text-fg">
            Quedan <strong>{e.pending.toLocaleString('es')}</strong> canciones sin metadatos.
            {e.estimated_bytes != null ? (
              <> Transferencia estimada: <strong>~{formatSize(e.estimated_bytes)}</strong> (media de {formatSize(e.avg_bytes_per_track ?? 0)} por canción en {e.sample.toLocaleString('es')} ya leídas).</>
            ) : (
              <> Aún no hay muestra suficiente para estimar la transferencia.</>
            )}
          </p>
          <p className="mt-1 text-muted">Solo lecturas parciales, con la misma concurrencia y pausas ante errores de Google. Los archivos que exijan descarga completa seguirán esperando tu permiso.</p>
          <div className="mt-2 flex gap-2">
            <button className="flex-1 rounded-full bg-accent py-1.5 font-medium text-accent-fg hover:brightness-110 disabled:opacity-50" disabled={start.isPending} onClick={() => start.mutate()}>
              Confirmar y empezar
            </button>
            <button className="rounded-full border border-line px-3 py-1.5 hover:bg-hover" onClick={() => setAsking(false)}>Cancelar</button>
          </div>
          {start.error && <p className="mt-1 text-red-400">{start.error.message}</p>}
        </>
      )}
    </div>
  )
}
