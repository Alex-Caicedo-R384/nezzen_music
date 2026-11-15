import { lazy, Suspense } from 'react'
import { useEditorStore } from './store'
const SongEditor = lazy(() => import('./SongEditor'))

export function EditorHost() {
  const track = useEditorStore((s) => s.track)
  return track ? <Suspense fallback={<p role="status" className="fixed bottom-24 right-4 z-50 rounded-lg bg-content p-3 text-fg">Abriendo editor…</p>}><SongEditor key={track.id} track={track} /></Suspense> : null
}
