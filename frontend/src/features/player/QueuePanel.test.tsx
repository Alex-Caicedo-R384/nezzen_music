import { render, screen, within } from '@testing-library/react'
import { beforeEach, expect, it } from 'vitest'
import { makeTrack } from '../../test/mockApi'
import { QueuePanel } from './QueuePanel'
import { usePlayerStore } from './playerStore'
import { useQueueMetaStore } from './queueMeta'

beforeEach(() => {
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
})

it('muestra las canciones en el orden real tras mover una manual entre las automáticas', () => {
  useQueueMetaStore.getState().prime([makeTrack(1), makeTrack(2), makeTrack(3), makeTrack(4)])
  const p = () => usePlayerStore.getState()
  p().playCollection(['t1', 't2', 't3'], 't1', { kind: 'library', label: 'Todas' })
  p().playNext(['t4'])
  p().moveUpcoming(p().queue.find((q) => q.id === 't4')!.uid, 1)
  render(<QueuePanel />)
  const panel = screen.getByRole('region', { name: 'Cola de reproducción' })
  expect(within(panel).getAllByRole('button', { name: /^Reproducir / }).map((b) => b.getAttribute('aria-label'))).toEqual([
    'Reproducir Canción 1', 'Reproducir Canción 2', 'Reproducir Canción 4', 'Reproducir Canción 3',
  ])
})
