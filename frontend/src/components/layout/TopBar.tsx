import { ChevronDown, Contrast, Menu, Moon, PanelLeft, PanelRight, Search, Settings2, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useCinemaStore } from '../../features/cinema/cinemaStore'
import { usePlayerStore } from '../../features/player/playerStore'
import { AccountMenu } from '../../features/auth/AccountMenu'
import { CommandPalette } from '../../features/search/CommandPalette'
import { VIEWS, type ViewId } from '../../features/library/views'
import { AppearanceDialog } from '../../features/settings/AppearanceDialog'
import { type Theme, useSettingsStore } from '../../features/settings/useSettingsStore'
import { EnrichmentIndicator } from '../../features/enrichment/EnrichmentIndicator'
import { SyncIndicator } from '../../features/sync/SyncIndicator'
import { useSyncActions, useSyncJob } from '../../features/sync/useSync'
import type { Account } from '../../types/api'
import { cn } from '../../lib/utils'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu'

const iconBtn =
  'grid size-8 place-items-center rounded-full text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent'

const NEXT_THEME: Record<Theme, Theme> = { dark: 'light', light: 'contrast', contrast: 'dark' }
const THEME_ICON = { dark: Sun, light: Contrast, contrast: Moon }

function MenuButton({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(className, 'flex items-center gap-1 rounded-full px-2.5 py-1 text-muted outline-none transition-colors hover:bg-hover hover:text-fg data-[state=open]:bg-hover data-[state=open]:text-fg')}>
        {label}
        <ChevronDown size={12} className="opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

const Pending = ({ children, when }: { children: string; when: string }) => (
  <DropdownMenuItem disabled>
    {children}
    <span className="text-[10px]">{when}</span>
  </DropdownMenuItem>
)

export function Logo() {
  return (
    <div
      className="size-7 shrink-0 rounded-[9px] shadow-[0_6px_18px_-6px_var(--accent)]"
      aria-hidden
      style={{
        background: 'linear-gradient(140deg, oklch(0.78 0.15 var(--accent-h)), oklch(0.52 0.2 calc(var(--accent-h) + 30)))',
        clipPath: 'polygon(0 100%, 0 0, 28% 0, 72% 62%, 72% 0, 100% 0, 100% 100%, 72% 100%, 28% 38%, 28% 100%)',
      }}
    />
  )
}

interface Props {
  onNavigate: (view: ViewId) => void
  account: Account
  view?: ViewId
}

export function TopBar({ onNavigate, account, view }: Props) {
  const { theme, setTheme, rightPanelOpen, toggleRightPanel, sidebarOpen, toggleSidebar } = useSettingsStore()
  const [appearance, setAppearance] = useState(false)
  const [search, setSearch] = useState({ open: false, initial: '' })
  const openSearch = (initial: string) => setSearch({ open: true, initial })
  const hasTrack = usePlayerStore((s) => !!s.currentUid)
  // Ctrl+K / ⌘K desde cualquier parte; Ctrl+Mayús+F alterna el modo cine.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'f' || e.key === 'F')) {
        const cinema = useCinemaStore.getState()
        if (!cinema.open && !usePlayerStore.getState().currentUid) return
        e.preventDefault()
        cinema.setOpen(!cinema.open)
        return
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        setSearch({ open: true, initial: '' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const running = useSyncJob().data?.status === 'running'
  const { start } = useSyncActions()
  const ThemeIcon = THEME_ICON[theme]
  return (
    <header className="nz-chrome aurora-edge flex h-14 shrink-0 items-center gap-2 rounded-panel px-3 sm:gap-3">
      <DropdownMenu>
        <DropdownMenuTrigger className={cn(iconBtn, 'md:hidden')} aria-label="Navegación">
          <Menu size={17} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {VIEWS.map((v) => (
            <DropdownMenuItem key={v.id} onSelect={() => onNavigate(v.id)} className={cn(view === v.id && 'text-accent')}>
              <span className="flex items-center gap-2"><v.icon size={14} /> {v.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="flex shrink-0 items-center gap-2.5 sm:pr-1 max-md:hidden">
        <Logo />
        <span className="whitespace-nowrap font-[family-name:var(--font-display)] text-[16px] font-semibold tracking-tight max-xl:sr-only">Nezzen Music</span>
      </div>

      <nav className="flex shrink-0 items-center text-[13px] max-sm:hidden" aria-label="Menú principal">
        <MenuButton label="Archivo">
          <DropdownMenuItem onSelect={() => onNavigate('songs')}>Todas las canciones</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onNavigate('folders')}>Carpetas de Google Drive…</DropdownMenuItem>
          <DropdownMenuItem disabled={running} onSelect={() => start.mutate({ mode: 'incremental' })}>
            Actualizar biblioteca
          </DropdownMenuItem>
        </MenuButton>
        <MenuButton label="Ver" className="max-md:hidden">
          <DropdownMenuItem onSelect={toggleSidebar}>{sidebarOpen ? 'Ocultar' : 'Mostrar'} barra lateral</DropdownMenuItem>
          <DropdownMenuItem onSelect={toggleRightPanel}>{rightPanelOpen ? 'Ocultar' : 'Mostrar'} panel de detalles</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setAppearance(true)}>Apariencia…</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!hasTrack} onSelect={() => useCinemaStore.getState().setOpen(true)}>Modo cine<span className="ml-auto pl-6 text-[11px] text-faint">Ctrl Mayús F</span></DropdownMenuItem>
        </MenuButton>
        <MenuButton label="Controles" className="max-lg:hidden">
          <Pending when="Entrega D">Reproducir / Pausar</Pending>
          <Pending when="Entrega D">Siguiente</Pending>
        </MenuButton>
      </nav>

      <div className="group/search relative mx-auto w-full min-w-0 max-w-lg">
        <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 z-[1] -translate-y-1/2 text-faint transition-colors group-hover/search:text-accent" />
        {/* Búsqueda global: abre la paleta; no filtra la tabla (eso está en «Filtrar tabla»). */}
        <input
          type="search"
          value=""
          readOnly
          onFocus={(e) => {
            e.currentTarget.blur()
            openSearch('')
          }}
          onKeyDown={(e) => {
            if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
              e.preventDefault()
              openSearch(e.key)
            }
          }}
          aria-label="Buscar en la biblioteca"
          aria-haspopup="dialog"
          placeholder="Buscar en toda tu biblioteca"
          className="h-10 w-full cursor-pointer rounded-full border border-line bg-chip pl-10 pr-16 text-[13px] shadow-[inset_0_1px_0_var(--rim-light)] outline-none transition-[border-color,background-color,box-shadow] duration-[var(--motion-feedback)] placeholder:text-muted hover:border-line-strong hover:bg-chip-strong hover:shadow-[inset_0_1px_0_var(--rim-light),0_0_0_4px_var(--accent-soft)]"
        />
        <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md border border-line bg-chip px-1.5 py-0.5 font-sans text-[10.5px] text-muted shadow-[inset_0_-1px_0_var(--line)] max-sm:hidden">Ctrl K</kbd>
      </div>
      {search.open && <CommandPalette open onOpenChange={(open) => setSearch((x) => ({ ...x, open }))} initial={search.initial} onLocate={() => onNavigate('songs')} />}

      <div className="flex shrink-0 items-center gap-0.5">
        <SyncIndicator />
        <EnrichmentIndicator />
        <button className={cn(iconBtn, 'max-sm:hidden')} onClick={() => setTheme(NEXT_THEME[theme])} aria-label="Cambiar tema" title="Cambiar tema">
          <ThemeIcon size={16} />
        </button>
        <button className={cn(iconBtn, 'max-md:hidden', sidebarOpen && 'text-accent')} onClick={toggleSidebar} aria-label="Barra lateral" aria-pressed={sidebarOpen} title="Barra lateral">
          <PanelLeft size={16} />
        </button>
        <button className={cn(iconBtn, 'max-lg:hidden', rightPanelOpen && 'text-accent')} onClick={toggleRightPanel} aria-label="Panel derecho" aria-pressed={rightPanelOpen} title="Panel de detalles">
          <PanelRight size={16} />
        </button>
        <button className={iconBtn} onClick={() => setAppearance(true)} aria-label="Configuración" title="Apariencia">
          <Settings2 size={16} />
        </button>
        <AccountMenu account={account} />
      </div>
      <AppearanceDialog open={appearance} onOpenChange={setAppearance} />
    </header>
  )
}
