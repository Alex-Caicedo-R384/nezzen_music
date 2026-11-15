import { motion } from 'motion/react'
import type { KeyboardEvent } from 'react'
import { LyricsPanel } from '../../features/lyrics/LyricsContent'
import { QueuePanel } from '../../features/player/QueuePanel'
import { usePlayerStore } from '../../features/player/playerStore'
import { useUiStore } from '../../features/player/uiStore'
import { DURATION, EASE, indicator } from '../../lib/motion'
import { cn } from '../../lib/utils'
import { useMotionPolicy } from '../motion/useMotionPolicy'
import { DetailsContent } from './TrackInspector'

type Tab = 'details' | 'queue' | 'lyrics'
const TABS: { id: Tab; label: string }[] = [{ id: 'details', label: 'Detalles' }, { id: 'queue', label: 'Cola' }, { id: 'lyrics', label: 'Letras' }]

/** Panel derecho (Nezzen Track Inspector): pestañas fijas arriba y contenido con su propia
 *  región de desplazamiento. El contenido de cada pestaña se monta igual que antes (la cola
 *  y las letras conservan su comportamiento); solo se anima su entrada. */
export function RightPanel() {
  const tab = useUiStore((s) => s.rightTab)
  const setTab = useUiStore((s) => s.setRightTab)
  const queueCount = usePlayerStore((s) => s.queue.length)
  const policy = useMotionPolicy()
  const pillMove = indicator(policy)
  const onKey = (e: KeyboardEvent, i: number) => {
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key]
    if (next === undefined) return
    e.preventDefault()
    const t = TABS[(next + TABS.length) % TABS.length].id
    setTab(t)
    document.getElementById(`nz-right-tab-${t}`)?.focus()
  }
  return (
    <aside aria-label="Panel de detalles" className="nz-glass aurora-halo flex h-full flex-col overflow-hidden rounded-panel">
      <div role="tablist" aria-label="Panel lateral" className="mx-3 mt-3 flex shrink-0 gap-0.5 rounded-full border border-line bg-chip p-1 shadow-[inset_0_1px_2px_oklch(0_0_0/0.18)]">
        {TABS.map((t, i) => {
          const on = tab === t.id
          return <button key={t.id} id={`nz-right-tab-${t.id}`} role="tab" aria-selected={on} aria-controls="nz-right-panel" tabIndex={on ? 0 : -1} onClick={() => setTab(t.id)} onKeyDown={(e) => onKey(e, i)}
            className={cn('relative min-w-0 flex-1 whitespace-nowrap rounded-full px-2 py-1.5 text-label font-medium outline-offset-1 transition-colors duration-[var(--motion-feedback)]', on ? 'text-fg' : 'text-muted hover:text-fg')}>
            {on && <motion.span layoutId="nz-right-tab" transition={pillMove} aria-hidden className="absolute inset-0 rounded-full bg-[oklch(1_0_0/0.11)] shadow-[inset_0_1px_0_var(--rim-light),0_4px_14px_-6px_oklch(0_0_0/0.6)] [[data-theme=light]_&]:bg-white [[data-theme=light]_&]:shadow-[0_2px_8px_-3px_oklch(0.3_0.03_280/0.35)]" />}
            <span className="relative inline-flex items-center gap-1.5">{t.label}{t.id === 'queue' && queueCount > 0 && <span className={cn('rounded-full px-1.5 text-[10px] font-semibold tabular-nums', on ? 'bg-accent-soft text-accent' : 'bg-chip text-faint')}>{queueCount.toLocaleString('es')}</span>}</span>
          </button>
        })}
      </div>
      <div id="nz-right-panel" role="tabpanel" aria-labelledby={`nz-right-tab-${tab}`} className="nz-scroll @container min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-3">
        <motion.div key={tab} initial={policy.instant ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: policy.instant ? 0 : DURATION.view, ease: EASE.out }} className="h-full">
          {tab === 'details' ? <DetailsContent /> : tab === 'queue' ? <QueuePanel /> : <LyricsPanel />}
        </motion.div>
      </div>
    </aside>
  )
}
