import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TABLE, EMPTY_FILTERS, useLibraryStore } from '../features/library/libraryStore'
import { usePlayerStore } from '../features/player/playerStore'
import { useQueueMetaStore } from '../features/player/queueMeta'
import { useUiStore } from '../features/player/uiStore'
import { useSettingsStore } from '../features/settings/useSettingsStore'
import { makeTrack, mockApi } from '../test/mockApi'
import App from './App'

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'load')
  useSettingsStore.getState().reset()
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: false, focusedTrackId: null, scope: null })
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  useUiStore.getState().reset()
})

const LIB = [
  makeTrack(1, { title: 'Luz', artist: 'Ana', md5_checksum: 'aaa', extension: 'mp3', codec: 'mp3', bitrate_kbps: 320 } as never),
  makeTrack(2, { title: 'Luz', artist: 'Ana', md5_checksum: 'aaa', extension: 'mp3', codec: 'mp3', bitrate_kbps: 320 } as never),
  makeTrack(3, { title: 'Mar', artist: 'Bob', md5_checksum: 'bbb', extension: 'mp3', codec: 'mp3', bitrate_kbps: 192 } as never),
  makeTrack(4, { title: 'Mar', artist: 'Bob', md5_checksum: 'ccc', extension: 'flac', codec: 'flac', bitrate_kbps: 900 } as never),
  makeTrack(5, { title: 'Sola', artist: 'Eva', md5_checksum: 'ddd' } as never),
]
async function start(tracks = LIB) {
  const state = mockApi({ tracks })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider>)
  await screen.findByRole('grid')
  return state
}
const nav = () => screen.getByRole('navigation', { name: 'Biblioteca' })

describe('Posibles duplicados', () => {
  it('aparece en el lateral con su contador y muestra los idénticos por MD5', async () => {
    await start()
    const item = await within(nav()).findByRole('button', { name: /Posibles duplicados/ })
    await waitFor(() => expect(item).toHaveTextContent('3')) // 1 idéntico (Luz) + 2 probables (Luz, Mar)
    await userEvent.click(item)
    const list = await screen.findByRole('list', { name: 'Grupos de duplicados idénticos' })
    const groups = within(list).getAllByRole('listitem', { name: /copias/ })
    expect(groups).toHaveLength(1)
    expect(within(groups[0]).getByText('Mismo archivo (MD5 idéntico)', { exact: false })).toBeInTheDocument()
    expect(within(groups[0]).queryByText('Mejor calidad')).not.toBeInTheDocument() // idénticos: misma calidad
    expect(screen.getByText(/Nezzen no borra ni modifica archivos/)).toBeInTheDocument()
  })

  it('probables: marca la copia de mejor calidad con datos reales (FLAC sobre MP3)', async () => {
    await start()
    await userEvent.click(await within(nav()).findByRole('button', { name: /Posibles duplicados/ }))
    await userEvent.click(await screen.findByRole('radio', { name: /Probables/ }))
    const list = await screen.findByRole('list', { name: 'Grupos de duplicados probables' })
    const mar = within(list).getByRole('listitem', { name: /^Mar: 2 copias/ })
    const best = within(mar).getByText('Mejor calidad').closest('li')!
    expect(best).toHaveTextContent('FLAC')
  })

  it('Reproducir no toca nada más; Localizar lleva a la tabla con la canción seleccionada', async () => {
    await start()
    await userEvent.click(await within(nav()).findByRole('button', { name: /Posibles duplicados/ }))
    const list = await screen.findByRole('list', { name: 'Grupos de duplicados idénticos' })
    await userEvent.click(within(list).getAllByRole('button', { name: /^Reproducir Luz/ })[1])
    await waitFor(() => expect(usePlayerStore.getState().current()?.id).toBe('t2'))
    await userEvent.click(within(list).getAllByRole('button', { name: /^Localizar Luz/ })[0])
    await screen.findByRole('grid')
    expect(useLibraryStore.getState().focusedTrackId).toBe('t1')
    expect(within(nav()).getByRole('button', { name: /^Todas las canciones/ })).toHaveAttribute('aria-current', 'page')
  })

  it('sin duplicados: estado vacío tranquilo', async () => {
    await start([makeTrack(1, { md5_checksum: 'x' } as never), makeTrack(2, { md5_checksum: 'y' } as never)])
    await userEvent.click(await within(nav()).findByRole('button', { name: /Posibles duplicados/ }))
    expect(await screen.findByText('Sin archivos repetidos')).toBeInTheDocument()
  })
})

describe('Posibles duplicados · falsos positivos', () => {
  it('«No es duplicado» oculta el grupo, actualiza el lateral y se puede deshacer', async () => {
    await start()
    const item = await within(nav()).findByRole('button', { name: /Posibles duplicados/ })
    await waitFor(() => expect(item).toHaveTextContent('3'))
    await userEvent.click(item)
    await userEvent.click(await screen.findByRole('radio', { name: /Probables/ }))
    const list = await screen.findByRole('list', { name: 'Grupos de duplicados probables' })
    const mar = within(list).getByRole('listitem', { name: /^Mar: 2 copias/ })
    await userEvent.click(within(mar).getByRole('button', { name: /No es duplicado/ }))
    await waitFor(() => expect(within(list).queryByRole('listitem', { name: /^Mar: 2 copias/ })).not.toBeInTheDocument())
    await waitFor(() => expect(item).toHaveTextContent('2'))
    await userEvent.click(await screen.findByRole('button', { name: 'Volver a mostrarlos' }))
    expect(await within(screen.getByRole('list', { name: 'Grupos de duplicados probables' })).findByRole('listitem', { name: /^Mar: 2 copias/ })).toBeInTheDocument()
  })
})
