import { useMutation, useQueryClient } from '@tanstack/react-query'
import { LogOut, RefreshCcw, ShieldOff, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Dialog, DialogContent } from '../../components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../../components/ui/dropdown-menu'
import { authStartUrl, deleteAccountData, disconnectAccount, logout } from '../../lib/api'
import type { Account } from '../../types/api'

type Confirm = null | 'disconnect' | 'delete'

export function AccountMenu({ account }: { account: Account }) {
  const qc = useQueryClient()
  const [confirm, setConfirm] = useState<Confirm>(null)
  const done = () => {
    setConfirm(null)
    qc.setQueryData(['session'], { authenticated: false, account: null })
    // No dejar datos de la cuenta en la caché del navegador.
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' })
  }
  const out = useMutation({ mutationFn: logout, onSuccess: done })
  const disc = useMutation({ mutationFn: disconnectAccount, onSuccess: done })
  const del = useMutation({ mutationFn: deleteAccountData, onSuccess: done })
  const initial = (account.display_name ?? account.email ?? '?').trim()[0]?.toUpperCase()
  const pending = disc.isPending || del.isPending

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="grid size-8 place-items-center rounded-full bg-accent-soft text-[13px] font-semibold text-accent ring-1 ring-inset ring-accent/30 hover:brightness-110" aria-label={`Cuenta: ${account.email ?? 'Google'}`}>
          {initial}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <div className="px-2.5 py-2">
            <p className="truncate font-medium">{account.display_name ?? 'Cuenta de Google'}</p>
            <p className="truncate text-[12px] text-muted">{account.email}</p>
            <p className="mt-1.5 text-[11px] text-faint">
              {account.access_mode === 'full' ? 'Acceso de solo lectura a Drive' : 'Acceso solo a lo que elijas'} · {account.client_profile === 'community' ? 'Community' : 'Developer'}
            </p>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <a href={authStartUrl({ profile: account.client_profile, mode: 'switch' })}>Cambiar de cuenta <RefreshCcw size={13} /></a>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => out.mutate()}>Cerrar sesión <LogOut size={13} /></DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Acceso y datos</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => setConfirm('disconnect')}>Desconectar y revocar acceso <ShieldOff size={13} /></DropdownMenuItem>
          <DropdownMenuItem className="text-red-400" onSelect={() => setConfirm('delete')}>Eliminar datos locales… <Trash2 size={13} /></DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirm !== null} onOpenChange={(v) => !v && setConfirm(null)}>
        <DialogContent
          title={confirm === 'delete' ? '¿Eliminar los datos locales de esta cuenta?' : '¿Desconectar Google Drive?'}
          description={
            confirm === 'delete'
              ? 'Se borran de este equipo la biblioteca, carpetas, preferencias, sesiones y tokens de esta cuenta, y se revoca el acceso. No se borra nada de Google Drive.'
              : 'Se revoca el acceso en Google, se borran los tokens y se cierran todas las sesiones de esta cuenta. La biblioteca local se conserva.'
          }
        >
          {(disc.error || del.error) && <p className="mb-3 text-[12px] text-red-400">{(disc.error ?? del.error)?.message}</p>}
          <div className="flex justify-end gap-2">
            <button className="rounded-full px-3.5 py-1.5 text-[12px] text-muted hover:bg-hover" onClick={() => setConfirm(null)}>Cancelar</button>
            <button
              className="rounded-full bg-red-500/90 px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-red-500 disabled:opacity-50"
              disabled={pending}
              onClick={() => (confirm === 'delete' ? del.mutate() : disc.mutate())}
            >
              {confirm === 'delete' ? 'Eliminar datos' : 'Desconectar'}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
