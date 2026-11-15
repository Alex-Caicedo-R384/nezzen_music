import * as CM from '@radix-ui/react-context-menu'
import type { ComponentProps } from 'react'
import { cn } from '../../lib/utils'
import { EnterSurface } from '../motion/surfaces'

export const ContextMenu = CM.Root
export const ContextMenuTrigger = CM.Trigger

export function ContextMenuContent({ className, ...p }: ComponentProps<typeof CM.Content>) {
  return (
    <CM.Portal>
      <CM.Content asChild {...p}>
        <EnterSurface className={cn('nz-glass-strong nz-rim z-50 min-w-52 origin-[var(--radix-context-menu-content-transform-origin)] rounded-menu p-1.5 text-fg', className)}>{p.children}</EnterSurface>
      </CM.Content>
    </CM.Portal>
  )
}

export function ContextMenuItem({ className, ...p }: ComponentProps<typeof CM.Item>) {
  return (
    <CM.Item
      className={cn(
        'flex cursor-default select-none items-center justify-between gap-6 rounded-lg px-2.5 py-1.5 outline-none transition-colors duration-100',
        'data-[highlighted]:bg-accent-soft data-[disabled]:text-faint',
        className,
      )}
      {...p}
    />
  )
}

export const ContextMenuSeparator = ({ className, ...p }: ComponentProps<typeof CM.Separator>) => (
  <CM.Separator className={cn('my-1 h-px bg-line', className)} {...p} />
)
export const ContextMenuLabel = ({ className, ...p }: ComponentProps<typeof CM.Label>) => (
  <CM.Label className={cn('px-2.5 py-1 text-caption uppercase tracking-wider text-faint', className)} {...p} />
)
