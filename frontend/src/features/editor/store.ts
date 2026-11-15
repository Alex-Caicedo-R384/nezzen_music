import { create } from 'zustand'
import type { Track } from '../../types/api'

export const useEditorStore = create<{ track: Track | null; open: (track: Track) => void; close: () => void }>((set) => ({
  track: null,
  open: (track) => set({ track }),
  close: () => set({ track: null }),
}))
