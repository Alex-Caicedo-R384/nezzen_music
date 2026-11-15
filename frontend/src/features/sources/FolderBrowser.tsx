import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronRight, Folder, HardDrive, Loader2, Music2 } from 'lucide-react'
import { useState } from 'react'
import { Dialog, DialogContent } from '../../components/ui/dialog'
import { addFolder, browseDrive } from '../../lib/api'
import { cn } from '../../lib/utils'

interface Crumb {
  id: string
  name: string
}

export function FolderBrowser({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [trail, setTrail] = useState<Crumb[]>([{ id: 'root', name: 'Mi unidad' }])
  const current = trail[trail.length - 1]
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['drive-browse', current.id], queryFn: ({ signal }) => browseDrive(current.id, signal), enabled: open, staleTime: 60_000 })
  const add = useMutation({
    mutationFn: addFolder,
    onSuccess: () => {
      for (const k of ['folders', 'drive-browse', 'scan', 'stats']) void qc.invalidateQueries({ queryKey: [k] })
      onOpenChange(false)
    },
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Elegir carpeta de Google Drive" description="Se registran IDs de Drive. Solo se leen metadatos; no se descarga audio ni se modifica nada." className="w-[min(94vw,620px)]">
        <nav aria-label="Ruta" className="mb-2 flex flex-wrap items-center gap-1 text-[12px] text-muted">
          {trail.map((c, i) => (
            <span key={c.id} className="flex items-center gap-1">
              {i > 0 && <ChevronRight size={12} className="text-faint" />}
              <button className={cn('rounded px-1.5 py-0.5 hover:bg-hover hover:text-fg', i === trail.length - 1 && 'font-medium text-fg')} onClick={() => setTrail(trail.slice(0, i + 1))}>
                {i === 0 ? <span className="flex items-center gap-1"><HardDrive size={12} />{c.name}</span> : c.name}
              </button>
            </span>
          ))}
        </nav>
        <div className="nz-scroll h-72 overflow-y-auto rounded-xl border border-line bg-hover">
          {list.isPending ? (
            <p className="flex h-full items-center justify-center gap-2 text-muted"><Loader2 size={15} className="animate-spin" /> Consultando Drive…</p>
          ) : list.error ? (
            <p className="p-4 text-red-400">{list.error.message}</p>
          ) : list.data.items.length === 0 ? (
            <p className="p-4 text-muted">Sin subcarpetas.</p>
          ) : (
            <ul>
              {list.data.items.map((f) => (
                <li key={f.id}>
                  <button
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-hover"
                    onClick={() => setTrail([...trail, { id: f.id, name: f.name }])}
                  >
                    <Folder size={15} className="text-accent" />
                    <span className="flex-1 truncate">{f.name}</span>
                    {f.registered && <span className="flex items-center gap-1 text-[11px] text-emerald-500"><Check size={12} />Registrada</span>}
                    <ChevronRight size={14} className="text-faint" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="mt-4 flex items-center justify-between gap-3">
          <p className="flex items-center gap-1.5 text-[12px] text-muted">
            {list.data && current.id !== 'root' && (
              <>
                <Music2 size={13} /> {list.data.audio_count} archivos de audio directamente aquí
              </>
            )}
          </p>
          <div className="flex gap-2">
            <button className="rounded-full px-3.5 py-1.5 text-[12px] text-muted hover:bg-hover hover:text-fg" onClick={() => onOpenChange(false)}>Cancelar</button>
            <button
              className="flex items-center gap-1.5 rounded-full bg-accent px-3.5 py-1.5 text-[12px] font-medium text-accent-fg hover:brightness-110 disabled:opacity-50"
              disabled={current.id === 'root' || add.isPending}
              onClick={() => add.mutate(current.id)}
              title={current.id === 'root' ? 'Entra en una carpeta concreta' : undefined}
            >
              {add.isPending && <Loader2 size={13} className="animate-spin" />}
              Usar «{current.name}»
            </button>
          </div>
        </div>
        {add.error && <p className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-400">{add.error.message}</p>}
      </DialogContent>
    </Dialog>
  )
}
