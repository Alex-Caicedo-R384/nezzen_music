import { useSyncExternalStore } from 'react'
import { create } from 'zustand'

/** Estado de interfaz del reproductor y los paneles (independiente de la cola). */
interface UiState {
  rightTab: 'details' | 'queue' | 'lyrics'
  detailsDrawer: boolean
  queueDrawer: boolean
  lyricsDrawer: boolean
  expandedPlayer: boolean
  setRightTab: (t: 'details' | 'queue' | 'lyrics') => void
  setDetailsDrawer: (v: boolean) => void
  setQueueDrawer: (v: boolean) => void
  setLyricsDrawer: (v: boolean) => void
  setExpandedPlayer: (v: boolean) => void
  reset: () => void
}

const INITIAL_UI = { rightTab: 'details' as const, detailsDrawer: false, queueDrawer: false, lyricsDrawer: false, expandedPlayer: false }

export const useUiStore = create<UiState>()((set) => ({
  ...INITIAL_UI,
  setRightTab: (rightTab) => set({ rightTab }),
  setDetailsDrawer: (detailsDrawer) => set({ detailsDrawer, ...(detailsDrawer && { queueDrawer: false, lyricsDrawer: false }) }),
  setQueueDrawer: (queueDrawer) => set({ queueDrawer, ...(queueDrawer && { detailsDrawer: false, lyricsDrawer: false }) }),
  setLyricsDrawer: (lyricsDrawer) => set({ lyricsDrawer, ...(lyricsDrawer && { detailsDrawer: false, queueDrawer: false }) }),
  setExpandedPlayer: (expandedPlayer) => set({ expandedPlayer, ...(expandedPlayer && { lyricsDrawer: false, detailsDrawer: false, queueDrawer: false }) }),
  reset: () => set(INITIAL_UI),
}))

/** ¿Pantalla estrecha (< 1024 px)? Ahí los detalles y la cola se abren como drawer. */
export const isNarrow = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 1023px)').matches

const QUERY = '(max-width: 1023px)'
function subscribe(cb: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const m = window.matchMedia(QUERY)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}

/** Reactivo: renderiza una sola variante (evita controles duplicados ocultos por CSS). */
export const useIsNarrow = () => useSyncExternalStore(subscribe, isNarrow, () => false)
