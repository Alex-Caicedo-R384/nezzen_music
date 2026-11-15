import { AlertTriangle, CheckCircle2, Loader2, X } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../../components/ui/dropdown-menu'
import { SCAN_STATUS_LABEL, formatDateTime } from '../../lib/format'
import { cn } from '../../lib/utils'
import { useSyncActions, useSyncJob } from './useSync'

export function SyncIndicator() {
  const { data: job } = useSyncJob()
  const { cancel } = useSyncActions()
  if (!job) return null
  const running = job.status === 'running'
  const bad = job.status === 'failed' || job.status === 'partial'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          'flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12px] text-muted hover:bg-hover hover:text-fg data-[state=open]:bg-hover',
          running && 'text-accent',
          bad && 'text-amber-500',
        )}
        aria-label="Estado de sincronización"
      >
        {running ? <Loader2 size={14} className="animate-spin" /> : bad ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
        <span className="hidden tabular-nums lg:inline">{running ? `${job.files_seen.toLocaleString('es')} archivos` : SCAN_STATUS_LABEL[job.status]}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-3">
        <p className="font-semibold">{running ? 'Sincronizando con Google Drive' : `Sincronización: ${SCAN_STATUS_LABEL[job.status].toLowerCase()}`}</p>
        <p className="mb-2 text-[11px] text-faint">{job.mode === 'full' ? 'Recorrido completo' : 'Cambios incrementales'} · {formatDateTime(job.started_utc)}</p>
        {running && job.current_dir && <p className="mb-2 truncate text-[12px] text-muted" title={job.current_dir}>{job.current_dir}</p>}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] text-muted">
          <dt>Encontrados</dt><dd className="text-right tabular-nums text-fg">{job.files_seen}</dd>
          <dt>Nuevos</dt><dd className="text-right tabular-nums text-fg">{job.files_added}</dd>
          <dt>Modificados</dt><dd className="text-right tabular-nums text-fg">{job.files_updated}</dd>
          <dt>Ausentes</dt><dd className="text-right tabular-nums text-fg">{job.files_missing}</dd>
          <dt>Carpetas</dt><dd className="text-right tabular-nums text-fg">{job.dirs_seen}</dd>
          <dt>Llamadas API</dt><dd className="text-right tabular-nums text-fg">{job.api_calls}</dd>
        </dl>
        {job.errors_count > 0 && (
          <div className="mt-2 max-h-28 overflow-y-auto rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-400">
            {job.errors.slice(0, 5).map((e, i) => (
              <p key={i} className="truncate" title={`${e.path}: ${e.error}`}>{e.path}: {e.error}</p>
            ))}
            {job.errors_count > 5 && <p>…y {job.errors_count - 5} más</p>}
          </div>
        )}
        {job.message && !running && <p className="mt-2 text-[11px] text-muted">{job.message}</p>}
        {running && (
          <button className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full border border-line py-1.5 text-[12px] hover:bg-hover" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
            <X size={13} /> Cancelar sincronización
          </button>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
