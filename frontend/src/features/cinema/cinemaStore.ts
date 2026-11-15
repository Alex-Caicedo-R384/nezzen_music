import { create } from 'zustand'

export type CinemaMode = 'cover' | 'lyrics'

interface CinemaState {
  open: boolean
  /** Cine ya cubre la pantalla (terminó su entrada): solo entonces se deja de pintar el shell. */
  covering: boolean
  mode: CinemaMode
  setOpen: (open: boolean) => void
  setCovering: (covering: boolean) => void
  setMode: (mode: CinemaMode) => void
  reset: () => void
}

const INITIAL = { open: false, covering: false, mode: 'cover' as const }

/** Estado exclusivamente visual: abrir Cine nunca cambia el reproductor. */
export const useCinemaStore = create<CinemaState>()((set) => ({
  ...INITIAL,
  // Al cerrar, el shell vuelve a pintarse al instante: se ve debajo mientras Cine se desvanece.
  setOpen: (open) => set({ open, ...(open ? { mode: 'cover' } : { covering: false }) }),
  setCovering: (covering) => set((s) => ({ covering: covering && s.open })),
  setMode: (mode) => set({ mode }),
  reset: () => set(INITIAL),
}))
