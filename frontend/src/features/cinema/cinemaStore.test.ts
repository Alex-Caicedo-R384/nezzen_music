import { afterEach, expect, it } from 'vitest'
import { useCinemaStore } from './cinemaStore'
import { usePlayerStore } from '../player/playerStore'

afterEach(() => useCinemaStore.getState().reset())

it('abre siempre en portada y cambiar de modo conserva la reproducción', () => {
  usePlayerStore.getState().report({ position: 42, duration: 180 })
  const before = usePlayerStore.getState()
  useCinemaStore.getState().setOpen(true)
  useCinemaStore.getState().setMode('lyrics')
  expect(useCinemaStore.getState()).toMatchObject({ open: true, mode: 'lyrics' })
  expect(usePlayerStore.getState()).toBe(before)
  useCinemaStore.getState().setOpen(false)
  useCinemaStore.getState().setOpen(true)
  expect(useCinemaStore.getState()).toMatchObject({ open: true, mode: 'cover' })
  useCinemaStore.getState().reset()
  expect(useCinemaStore.getState()).toMatchObject({ open: false, mode: 'cover' })
})
