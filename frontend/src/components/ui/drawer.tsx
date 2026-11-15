import * as D from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { cn } from '../../lib/utils'
import { EnterScrim, EnterSurface } from '../motion/surfaces'

/** Panel deslizante accesible (foco atrapado, Escape, aria-modal) para pantallas
 *  estrechas: en móvil sube desde abajo; en tableta se abre a la derecha. */
export function Drawer({ open, onOpenChange, title, children, className }: { open: boolean; onOpenChange: (v: boolean) => void; title: string; children: ReactNode; className?: string }) {
  // Hoja inferior en móvil (sube) y lateral en tableta (entra desde la derecha).
  const side = useMediaQuery('(min-width: 640px)')
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay asChild><EnterScrim className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]" /></D.Overlay>
        <D.Content aria-describedby={undefined} asChild>
          <EnterSurface kind="sheet" axis={side ? 'x' : 'y'}
          className={cn(
            'nz-glass-strong nz-rim nz-drawer fixed z-50 flex flex-col overflow-hidden text-fg outline-none',
            'inset-x-0 bottom-0 max-h-[88vh] rounded-t-[22px] sm:inset-y-2 sm:left-auto sm:right-2 sm:max-h-none sm:w-[380px] sm:rounded-[20px]',
            className,
          )}
          >
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <span aria-hidden className="absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-line-strong sm:hidden" />
            <D.Title className="text-title font-semibold">{title}</D.Title>
            <D.Close className="grid size-8 place-items-center rounded-full text-muted hover:bg-hover hover:text-fg" aria-label="Cerrar">
              <X size={16} />
            </D.Close>
          </div>
          <div className="nz-scroll min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
          </EnterSurface>
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}
