import { EditorHost } from '../features/editor/EditorHost'
import { X } from 'lucide-react'
import { useEffect, useState, useCallback } from 'react'
import { type AuthNotice, AuthGate } from '../features/auth/AuthGate'
import { useSession } from '../features/auth/useSession'
import { EmptyState } from '../components/layout/EmptyState'
import { PlayerBar } from '../components/layout/PlayerBar'
import { ResizeHandle } from '../components/layout/ResizeHandle'
import { RightPanel } from '../components/layout/RightPanel'
import { Sidebar } from '../components/layout/Sidebar'
import { TopBar } from '../components/layout/TopBar'
import { useAutoEnrichmentSync } from '../features/enrichment/useAutoEnrichment'
import { useLyricsPrefetch } from '../features/lyrics/useLyrics'
import { LibraryView } from '../features/library/LibraryView'
import { CollectionsView } from '../features/library/CollectionsView'
import { usePreferencesSync } from '../features/library/usePreferencesSync'
import { VIEWS, type ViewId } from '../features/library/views'
import { useAppearanceSync, useApplyAppearance } from '../features/settings/useAppearanceSync'
import { RIGHT_PANEL_MAX, RIGHT_PANEL_MIN, SIDEBAR_MAX, SIDEBAR_MIN, useSettingsStore } from '../features/settings/useSettingsStore'
import { SourcesView } from '../features/sources/SourcesView'
import { AudioEngine } from '../features/player/AudioEngine'
import { MobileDrawers } from '../features/player/MobileDrawers'
import { usePlayerPersistence } from '../features/player/usePlayerPersistence'
import { ExpandedPlayer } from '../features/player/ExpandedPlayer'
import { useIsNarrow, useUiStore } from '../features/player/uiStore'
import Cinema from '../features/cinema/Cinema'
import { GroupView } from '../features/library/GroupView'
import { DuplicatesView } from '../features/library/DuplicatesView'
import { useLibraryStore, type LibraryScope } from '../features/library/libraryStore'
import { useCinemaStore } from '../features/cinema/cinemaStore'
import { UiMotionProvider } from '../components/motion/UiMotionProvider'
import { ViewTransition } from '../components/motion/ViewTransition'

export default function App() {
  useApplyAppearance()
  return (
    <>
      <div className="nz-ambient" aria-hidden />
      <div className="relative z-[1] h-full">
        <AuthGate>{(notice, dismiss) => <ShellForAccount notice={notice} dismiss={dismiss} />}</AuthGate>
      </div>
    </>
  )
}

/** Un Shell por cuenta: al cambiar de cuenta se desmonta todo (cola, audio, preferencias). */
function ShellForAccount(props: { notice: AuthNotice | null; dismiss: () => void }) {
  const id = useSession().data!.account!.id
  return <Shell key={id} {...props} />
}

function Shell({ notice, dismiss }: { notice: AuthNotice | null; dismiss: () => void }) {
  const account = useSession().data!.account!
  const [view, setViewState] = useState<ViewId>(() => (notice?.ok ? 'folders' : 'songs'))
  // Navegar desde el menú o el lateral cierra el álbum/artista/género abierto (ámbito);
  // abrir una agrupación fija el ámbito y muestra sus canciones en la vista de canciones.
  const setView = useCallback((v: ViewId) => { useLibraryStore.getState().clearScope(); setViewState(v) }, [])
  const openGroup = useCallback((scope: LibraryScope) => { useLibraryStore.getState().openScope(scope); setViewState('songs') }, [])
  const { sidebarWidth, setSidebarWidth, sidebarOpen, rightPanelOpen, rightPanelWidth, setRightPanelWidth } = useSettingsStore()
  const narrow = useIsNarrow()
  usePreferencesSync()
  useAppearanceSync()
  useAutoEnrichmentSync()
  useLyricsPrefetch(account.id)
  usePlayerPersistence()
  useEffect(() => () => useUiStore.getState().reset(), [])
  useEffect(() => () => useCinemaStore.getState().reset(), [])

  const current = VIEWS.find((v) => v.id === view)!
  // Cine cubre toda la pantalla: la interfaz de debajo deja de pintarse (incluidas sus capas
  // con desenfoque). El audio sigue en el DOM; Cine vive en un portal fuera de este contenedor.
  // Durante la entrada de Cine el shell sigue visible debajo (fundido); al cubrirse, deja de pintarse.
  const covered = useCinemaStore((s) => s.open && s.covering)

  return (
    <UiMotionProvider accountId={account.id}>
    <div className="flex h-full flex-col gap-2 p-2" data-covered={covered || undefined}>
      <TopBar onNavigate={setView} account={account} view={view} />
      {notice && (
        <div role="status" className={`nz-glass flex items-center justify-between gap-3 rounded-xl px-4 py-2 text-[12px] ${notice.ok ? 'text-emerald-400' : 'text-red-400'}`}>
          {notice.text}
          <button onClick={dismiss} aria-label="Cerrar aviso" className="opacity-70 hover:opacity-100"><X size={14} /></button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 gap-2">
        {sidebarOpen && (
          <div style={{ width: sidebarWidth }} className="relative shrink-0 max-md:hidden">
            <Sidebar active={view} onSelect={setView} />
            <div className="absolute -right-2 top-0 h-full">
              <ResizeHandle width={sidebarWidth} min={SIDEBAR_MIN} max={SIDEBAR_MAX} onChange={setSidebarWidth} />
            </div>
          </div>
        )}
        <main className="nz-glass min-w-0 flex-1 overflow-hidden rounded-panel" aria-label={current.label}>
          <ViewTransition id={view} className="h-full">
          {view === 'songs' ? (
            <LibraryView onOpenSources={() => setView('folders')} onBack={(from) => setView(from)} />
          ) : view === 'albums' || view === 'artists' || view === 'genres' ? (
            <GroupView key={view} kind={view} onOpen={openGroup} />
          ) : view === 'duplicates' ? (
            <DuplicatesView onLocate={() => setView('songs')} />
          ) : view === 'folders' ? (
            <SourcesView account={account} />
          ) : view === 'favorites' || view === 'playlists' || view === 'recent' ? (
            <CollectionsView key={view} view={view} />
          ) : (
            <EmptyState key={current.id} icon={current.icon} title={current.label} description={current.blurb} badge={`Disponible en la ${current.arrivesIn}`} />
          )}
          </ViewTransition>
        </main>
        {rightPanelOpen && !narrow && (
          // El panel cede ancho para que la biblioteca conserve ~760 px (tabla completa, no
          // la lista de dos líneas): a 1280 px queda en 300; desde ~1440 px usa el elegido.
          <div style={{ width: rightPanelWidth, maxWidth: `max(300px, calc(100vw - ${sidebarOpen ? sidebarWidth : 0}px - 780px))` }} className="relative shrink-0 max-lg:hidden">
            <div className="absolute -left-2 top-0 h-full">
              <ResizeHandle edge="left" label="Redimensionar panel de detalles" width={rightPanelWidth} min={RIGHT_PANEL_MIN} max={RIGHT_PANEL_MAX} onChange={setRightPanelWidth} />
            </div>
            <RightPanel />
          </div>
        )}
      </div>
      <PlayerBar />
      <AudioEngine />
      <EditorHost />
      <MobileDrawers />
      <ExpandedPlayer />
      <Cinema />
    </div>
    </UiMotionProvider>
  )
}
