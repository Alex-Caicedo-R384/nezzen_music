import { useQuery } from '@tanstack/react-query'
import { LayoutGroup, motion } from 'motion/react'
import { useMotionPolicy } from '../motion/useMotionPolicy'
import { indicator } from '../../lib/motion'
import { fetchDuplicates, fetchStats } from '../../lib/api'
import { VIEWS, type ViewDef, type ViewId } from '../../features/library/views'
import { cn } from '../../lib/utils'

interface Props {
  active: ViewId
  onSelect: (id: ViewId) => void
}

const LIBRARY: ViewId[] = ['songs', 'albums', 'artists', 'genres', 'duplicates', 'folders']
const COLLECTIONS: ViewId[] = ['favorites', 'playlists', 'recent']

function Item({ view, active, onSelect, count }: { view: ViewDef; active: boolean; onSelect: (id: ViewId) => void; count?: number }) {
  const Icon = view.icon
  const transition = indicator(useMotionPolicy())
  return (
    <button
      onClick={() => onSelect(view.id)}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group relative flex items-center gap-3 rounded-xl px-3 py-2 text-left text-muted transition-colors duration-[var(--motion-feedback)] hover:bg-hover hover:text-fg active:bg-chip-strong',
        active && 'bg-linear-to-r from-accent-soft to-chip font-medium text-fg shadow-[inset_0_1px_0_var(--rim-light)] hover:from-accent-soft',
        !view.ready && 'opacity-60',
      )}
    >
      {/* Indicador compartido: se desliza a la vista nueva (transform, sin reflujo). */}
      {active && <motion.span layoutId="nz-nav-active" transition={transition} aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-accent" />}
      <Icon size={17} strokeWidth={1.8} className={cn('shrink-0 transition-colors', active ? 'text-accent' : 'text-faint group-hover:text-fg')} />
      <span className="min-w-0 flex-1 truncate">{view.label}</span>
      {count != null && count > 0 && <span className="text-caption tabular-nums text-faint">{count.toLocaleString('es')}</span>}
      {!view.ready && <span className="sr-only"> (próximamente)</span>}
    </button>
  )
}

export function Sidebar({ active, onSelect }: Props) {
  const stats = useQuery({ queryKey: ['stats'], queryFn: ({ signal }) => fetchStats(signal), staleTime: 10_000 })
  // Grupos de posibles duplicados (idénticos + probables): una consulta ligera, en caché.
  const dups = useQuery({ queryKey: ['duplicates-count'], queryFn: ({ signal }) => fetchDuplicates('exact', 0, 1, signal), staleTime: 30_000, refetchOnWindowFocus: true, refetchInterval: 60_000 })
  const dupCount = dups.data ? dups.data.counts.exact + dups.data.counts.probable : undefined
  const byId = (id: ViewId) => VIEWS.find((v) => v.id === id)!
  return (
    <LayoutGroup id="nz-sidebar">
    <nav aria-label="Biblioteca" className="nz-chrome flex h-full flex-col gap-0.5 overflow-y-auto rounded-panel p-2.5">
      <p className="px-3 pb-1.5 pt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-faint">Biblioteca</p>
      {LIBRARY.map((id) => (
        <Item key={id} view={byId(id)} active={active === id} onSelect={onSelect} count={id === 'songs' ? stats.data?.visible : id === 'duplicates' ? dupCount : undefined} />
      ))}
      <p className="mt-4 flex items-center gap-2 px-3 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-faint">Colecciones <span className="rounded-full border border-line px-1.5 py-px text-[9px] tracking-wider">Próximamente</span></p>
      {COLLECTIONS.map((id) => (
        <Item key={id} view={byId(id)} active={active === id} onSelect={onSelect} />
      ))}
    </nav>
    </LayoutGroup>
  )
}
