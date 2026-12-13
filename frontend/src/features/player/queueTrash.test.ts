import { waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { makeTrack, mockApi } from '../../test/mockApi'
import { usePlayerStore } from './playerStore'
import { ensureMeta, useQueueMetaStore } from './queueMeta'

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'load')
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
})

it('las canciones en la papelera de Drive salen de la cola al conocer su estado', async () => {
  mockApi({ tracks: [makeTrack(1), makeTrack(2, { availability: 'trashed' }), makeTrack(3)] })
  usePlayerStore.getState().replaceQueue(['t1', 't2', 't3'], 0)
  ensureMeta(['t1', 't2', 't3'])
  await waitFor(() => expect(usePlayerStore.getState().queue.map((q) => q.id)).toEqual(['t1', 't3']))
  expect(usePlayerStore.getState().current()?.id).toBe('t1')
})

it('si la canción actual está en la papelera, avanza a la siguiente disponible', async () => {
  mockApi({ tracks: [makeTrack(1, { availability: 'trashed' }), makeTrack(2)] })
  usePlayerStore.getState().replaceQueue(['t1', 't2'], 0)
  ensureMeta(['t1', 't2'])
  await waitFor(() => expect(usePlayerStore.getState().queue.map((q) => q.id)).toEqual(['t2']))
  expect(usePlayerStore.getState().current()?.id).toBe('t2')
})

it('las canciones que Drive marca como ausentes salen de la cola', async () => {
  mockApi({ tracks: [makeTrack(1), makeTrack(2, { availability: 'missing' }), makeTrack(3)] })
  usePlayerStore.getState().replaceQueue(['t1', 't2', 't3'], 0)
  ensureMeta(['t1', 't2', 't3'])
  await waitFor(() => expect(usePlayerStore.getState().queue.map((q) => q.id)).toEqual(['t1', 't3']))
  expect(usePlayerStore.getState().current()?.id).toBe('t1')
})

it('si la canción actual está ausente, avanza a la siguiente disponible', async () => {
  mockApi({ tracks: [makeTrack(1, { availability: 'missing' }), makeTrack(2)] })
  usePlayerStore.getState().replaceQueue(['t1', 't2'], 0)
  ensureMeta(['t1', 't2'])
  await waitFor(() => expect(usePlayerStore.getState().queue.map((q) => q.id)).toEqual(['t2']))
  expect(usePlayerStore.getState().current()?.id).toBe('t2')
})
