import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TABLE, EMPTY_FILTERS, useLibraryStore } from '../library/libraryStore'
import { usePlayerStore } from '../player/playerStore'
import { useQueueMetaStore } from '../player/queueMeta'
import { makeTrack, mockApi } from '../../test/mockApi'
import { CommandPalette } from './CommandPalette'

function Search() {
  const [open, setOpen] = useState(true)
  return open && <CommandPalette open onOpenChange={setOpen} initial="rise" onLocate={() => {}} />
}

function renderSearch() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}><Search /></QueryClientProvider>)
}

beforeEach(() => {
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: true, focusedTrackId: null, locate: null, reveal: false })
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  mockApi({ tracks: [makeTrack(1, { title: 'Rise Up' }), makeTrack(2)] })
})
afterEach(() => vi.useRealTimers())

describe('gestos de búsqueda global', () => {
  it('doble clic reproduce sin consumir antes el resultado como localización', async () => {
    renderSearch()
    await userEvent.dblClick(await screen.findByRole('option', { name: /Rise Up/ }))
    await waitFor(() => expect(usePlayerStore.getState().current()?.id).toBe('t1'))
    expect(useLibraryStore.getState().locate).toBeNull()
    expect(useLibraryStore.getState().focusedTrackId).toBeNull()
  })

  it('clic simple espera el segundo clic y después localiza sin reproducir', async () => {
    renderSearch()
    const option = await screen.findByRole('option', { name: /Rise Up/ })
    vi.useFakeTimers()
    fireEvent.click(option)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(useLibraryStore.getState().locate).toBeNull()
    await act(async () => vi.advanceTimersByTimeAsync(500))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(useLibraryStore.getState().locate?.id).toBe('t1')
    expect(usePlayerStore.getState().queue).toEqual([])
  })

  it('Intro localiza inmediatamente sin esperar al intervalo del doble clic', async () => {
    renderSearch()
    await screen.findByRole('option', { name: /Rise Up/ })
    vi.useFakeTimers()
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
    expect(useLibraryStore.getState().locate?.id).toBe('t1')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(usePlayerStore.getState().queue).toEqual([])
  })

  it('cambiar la consulta cancela la localización pendiente', async () => {
    renderSearch()
    const option = await screen.findByRole('option', { name: /Rise Up/ })
    vi.useFakeTimers()
    fireEvent.click(option)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'canción' } })
    await act(async () => vi.advanceTimersByTimeAsync(500))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(useLibraryStore.getState().locate).toBeNull()
    expect(usePlayerStore.getState().queue).toEqual([])
  })

  it('cerrar la búsqueda cancela la localización pendiente', async () => {
    renderSearch()
    const option = await screen.findByRole('option', { name: /Rise Up/ })
    vi.useFakeTimers()
    fireEvent.click(option)
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar búsqueda' }))
    await act(async () => vi.advanceTimersByTimeAsync(500))
    expect(useLibraryStore.getState().locate).toBeNull()
    expect(usePlayerStore.getState().queue).toEqual([])
  })

  it('desmontar la búsqueda cancela la localización pendiente', async () => {
    const view = renderSearch()
    const option = await screen.findByRole('option', { name: /Rise Up/ })
    vi.useFakeTimers()
    fireEvent.click(option)
    view.unmount()
    await act(async () => vi.advanceTimersByTimeAsync(500))
    expect(useLibraryStore.getState().locate).toBeNull()
    expect(usePlayerStore.getState().queue).toEqual([])
  })
})
