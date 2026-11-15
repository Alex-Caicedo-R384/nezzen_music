import * as DM from '@radix-ui/react-dropdown-menu'
import type { ComponentProps } from 'react'
import { cn } from '../../lib/utils'
import { EnterSurface } from '../motion/surfaces'

export const DropdownMenu = DM.Root
export const DropdownMenuTrigger = DM.Trigger

export function DropdownMenuContent({ className, sideOffset = 6, ...p }: ComponentProps<typeof DM.Content>) {
  return (
    <DM.Portal>
      {/* Escala breve desde el origen que calcula Radix (lado del disparador). */}
      <DM.Content sideOffset={sideOffset} asChild {...p}>
        <EnterSurface className={cn('nz-glass-strong nz-rim z-50 min-w-48 origin-[var(--radix-dropdown-menu-content-transform-origin)] rounded-menu p-1.5 text-fg', className)}>{p.children}</EnterSurface>
      </DM.Content>
    </DM.Portal>
  )
}

export function DropdownMenuItem({ className, ...p }: ComponentProps<typeof DM.Item>) {
  return (
    <DM.Item
      className={cn(
        'flex cursor-default select-none items-center justify-between gap-6 rounded-lg px-2.5 py-1.5 outline-none transition-colors duration-100',
        'data-[highlighted]:bg-accent-soft data-[highlighted]:shadow-[inset_0_1px_0_var(--rim-light)] data-[disabled]:text-faint',
        className,
      )}
      {...p}
    />
  )
}

export const DropdownMenuLabel = ({ className, ...p }: ComponentProps<typeof DM.Label>) => (
  <DM.Label className={cn('px-2.5 py-1 text-caption uppercase tracking-wider text-faint', className)} {...p} />
)
export const DropdownMenuSeparator = ({ className, ...p }: ComponentProps<typeof DM.Separator>) => (
  <DM.Separator className={cn('my-1 h-px bg-line', className)} {...p} />
)

export function DropdownMenuCheckboxItem({ className, children, ...p }: ComponentProps<typeof DM.CheckboxItem>) {
  return (
    <DM.CheckboxItem
      className={cn(
        'flex cursor-default select-none items-center gap-2.5 rounded-md px-2.5 py-1.5 outline-none',
        'data-[highlighted]:bg-accent-soft data-[highlighted]:shadow-[inset_0_1px_0_var(--rim-light)] data-[disabled]:text-faint',
        className,
      )}
      {...p}
    >
      <span className="grid size-4 place-items-center rounded border border-line data-[state=checked]:border-accent data-[state=checked]:bg-accent">
        <DM.ItemIndicator>
          <svg viewBox="0 0 12 12" className="size-3 text-accent-fg" aria-hidden><path d="M2.5 6.5 5 9l4.5-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </DM.ItemIndicator>
      </span>
      {children}
    </DM.CheckboxItem>
  )
}
