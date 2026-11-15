import * as D from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { EnterScrim, EnterSurface } from '../motion/surfaces'

export const Dialog = D.Root
export const DialogTrigger = D.Trigger
export const DialogClose = D.Close

export function DialogContent({ className, children, title, description, ...p }: ComponentProps<typeof D.Content> & { title: string; description?: ReactNode }) {
  return (
    <D.Portal>
      <D.Overlay asChild><EnterScrim className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px]" /></D.Overlay>
      <D.Content asChild {...p}>
        <EnterSurface kind="panel" axis="scale"
          className={cn(
            'fixed left-1/2 top-1/2 z-50 w-[min(92vw,520px)] -translate-x-1/2 -translate-y-1/2 nz-glass-strong nz-rim rounded-2xl p-5 text-fg outline-none',
            className,
          )}
        >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <D.Title className="text-title font-semibold">{title}</D.Title>
            {description && <D.Description className="mt-1 text-muted">{description}</D.Description>}
          </div>
          <D.Close className="grid size-7 place-items-center rounded-md text-muted transition-colors duration-[var(--motion-feedback)] hover:bg-hover hover:text-fg active:bg-chip-strong" aria-label="Cerrar">
            <X size={15} />
          </D.Close>
        </div>
        {children}
        </EnterSurface>
      </D.Content>
    </D.Portal>
  )
}
