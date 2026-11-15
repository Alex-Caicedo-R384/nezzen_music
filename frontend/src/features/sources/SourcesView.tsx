import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Cloud, FileAudio, FolderPlus, Loader2, MousePointerClick, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Dialog, DialogContent } from '../../components/ui/dialog'
import { authStartUrl, fetchFolders, removeFolder, updateFolder } from '../../lib/api'
import { SCAN_STATUS_LABEL, formatCount, formatDateTime } from '../../lib/format'
import { cn } from '../../lib/utils'
import type { Account, MusicFolder } from '../../types/api'
import { useSyncActions, useSyncJob } from '../sync/useSync'
import { FolderBrowser } from './FolderBrowser'

const STATUS: Record<string, { label: string; tone: string }> = {
  available: { label: 'Disponible', tone: 'text-emerald-500' },
  unavailable: { label: 'No disponible', tone: 'text-amber-500' },
  auth_required: { label: 'Requiere reconectar', tone: 'text-amber-500' },
  unknown: { label: 'Sin comprobar', tone: 'text-faint' },
}

export function SourcesView({ account }: { account: Account }) {
  const folders = useQuery({ queryKey: ['folders'], queryFn: ({ signal }) => fetchFolders(signal) })
  const [browsing, setBrowsing] = useState(false)
  const connected = account.connected
  const picker = account.access_mode === 'picker'
  const addBtn = 'flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[12px] text-muted hover:bg-hover hover:text-fg'
  return (
    <section className="nz-scroll mx-auto flex h-full max-w-3xl flex-col gap-6 overflow-y-auto px-4 py-6 sm:px-6" aria-label="Carpetas">
      <header>
        <h1 className="text-[22px] font-semibold tracking-tight">Carpetas</h1>
        <p className="mt-0.5 text-[12px] text-muted">Tu música vive en Google Drive. Nezzen guarda los IDs de lo que elijas y recuerda tu biblioteca entre sesiones.</p>
      </header>
      <AccountCard account={account} />
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[13px] font-semibold">Música de la biblioteca</h2>
          {picker ? (
            <a className={addBtn} href={authStartUrl({ mode: 'pick' })}>
              <MousePointerClick size={14} /> Elegir en Google Drive
            </a>
          ) : (
            <button className={cn(addBtn, 'disabled:opacity-40')} onClick={() => setBrowsing(true)} disabled={!connected}>
              <FolderPlus size={14} /> Añadir carpeta
            </button>
          )}
        </div>
        {folders.data?.length ? (
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-hover">
            {folders.data.map((f) => (
              <FolderRow key={f.id} folder={f} connected={connected} />
            ))}
          </ul>
        ) : (
          <div className="rounded-xl border border-dashed border-line p-8 text-center text-muted">
            {folders.isPending ? 'Cargando…' : picker ? 'Elige las carpetas o canciones que quieras usar con el selector de Google.' : 'Aún no has elegido carpetas.'}
          </div>
        )}
        {picker && (
          <p className="mt-2 text-[11px] text-faint">
            Con el permiso <code>drive.file</code>, Google solo autoriza lo que eliges. Si añades canciones nuevas a Drive, puede que debas elegirlas otra vez.
          </p>
        )}
      </div>
      {connected && !picker && <FolderBrowser open={browsing} onOpenChange={setBrowsing} />}
    </section>
  )
}

function AccountCard({ account }: { account: Account }) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border border-line bg-gradient-to-br from-surface to-surface-2 p-4">
      <div className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent">
        <Cloud size={22} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Google Drive</p>
        {account.connected ? (
          <p className="flex items-center gap-1.5 text-[12px] text-muted">
            <CheckCircle2 size={13} className="text-emerald-500" /> Conectado como <strong className="truncate font-medium text-fg">{account.email}</strong>
          </p>
        ) : (
          <p className="flex items-center gap-1.5 text-[12px] text-amber-500">
            <AlertTriangle size={13} /> Autorización revocada o caducada.{' '}
            <a className="underline" href={authStartUrl({ profile: account.client_profile })}>Volver a conectar</a>
          </p>
        )}
        <p className="mt-1 flex items-center gap-1 text-[11px] text-faint">
          <ShieldCheck size={12} /> {account.access_mode === 'full' ? 'Solo lectura (drive.readonly)' : 'Solo lo que elijas (drive.file)'} · los tokens nunca salen del backend
        </p>
      </div>
    </div>
  )
}

function FolderRow({ folder, connected }: { folder: MusicFolder; connected: boolean }) {
  const qc = useQueryClient()
  const job = useSyncJob().data
  const { start } = useSyncActions()
  const [confirm, setConfirm] = useState(false)
  const invalidate = () => {
    for (const k of ['folders', 'tracks', 'stats', 'filter-options', 'health']) void qc.invalidateQueries({ queryKey: [k] })
  }
  const toggle = useMutation({ mutationFn: () => updateFolder(folder.id, { enabled: !folder.enabled }), onSuccess: invalidate })
  const remove = useMutation({ mutationFn: () => removeFolder(folder.id), onSuccess: () => { setConfirm(false); invalidate() } })
  const running = job?.status === 'running'
  const syncingThis = running && job?.current_folder_id === folder.id
  const st = STATUS[folder.status] ?? STATUS.unknown
  return (
    <li className={cn('flex flex-wrap items-center gap-3 px-4 py-3', !folder.enabled && 'opacity-60')}>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate font-medium">{folder.kind === 'file' && <FileAudio size={13} className="text-accent" />}{folder.name}</p>
        <p className="truncate text-[11px] text-faint" title={folder.path}>{folder.path}</p>
        <p className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-muted">
          <span className={st.tone}>{st.label}</span>
          <span>{formatCount(folder.track_count, 'canción', 'canciones')}</span>
          {folder.missing_count > 0 && <span className="flex items-center gap-1 text-amber-500"><AlertTriangle size={11} />{folder.missing_count} no disponibles</span>}
          <span>
            {folder.last_scan_utc ? <>Último escaneo {formatDateTime(folder.last_scan_utc)} · {SCAN_STATUS_LABEL[folder.last_scan_status ?? ''] ?? folder.last_scan_status}</> : 'Nunca escaneada'}
          </span>
        </p>
      </div>
      <label className="flex items-center gap-2 text-[12px] text-muted">
        <input type="checkbox" className="nz-check" checked={folder.enabled} onChange={() => toggle.mutate()} /> Habilitada
      </label>
      <button
        className="grid size-8 place-items-center rounded-full text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
        onClick={() => start.mutate({ mode: 'full', folder_id: folder.id })}
        disabled={!connected || running}
        aria-label={`Sincronización completa de ${folder.name}`}
        title="Sincronización completa"
      >
        {syncingThis ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
      </button>
      <button className="grid size-8 place-items-center rounded-full text-muted hover:bg-red-500/10 hover:text-red-400 disabled:opacity-40" onClick={() => setConfirm(true)} disabled={running} aria-label={`Quitar ${folder.name}`} title="Quitar de la biblioteca">
        <Trash2 size={15} />
      </button>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent
          title={`¿Quitar «${folder.name}»?`}
          description={`Se quitará de la configuración junto con ${formatCount(folder.track_count, 'registro', 'registros')} de la biblioteca local. No se borra nada en Google Drive.`}
        >
          {remove.error && <p className="mb-3 text-[12px] text-red-400">{remove.error.message}</p>}
          <div className="flex justify-end gap-2">
            <button className="rounded-full px-3.5 py-1.5 text-[12px] text-muted hover:bg-hover" onClick={() => setConfirm(false)}>Cancelar</button>
            <button className="rounded-full bg-red-500/90 px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-red-500" onClick={() => remove.mutate()} disabled={remove.isPending}>
              Quitar carpeta
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </li>
  )
}
