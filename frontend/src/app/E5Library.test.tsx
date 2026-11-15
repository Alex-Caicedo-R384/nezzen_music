import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TABLE, EMPTY_FILTERS, useLibraryStore } from '../features/library/libraryStore'
import { usePlayerStore } from '../features/player/playerStore'
import { useQueueMetaStore } from '../features/player/queueMeta'
import { useUiStore } from '../features/player/uiStore'
import { useSettingsStore } from '../features/settings/useSettingsStore'
import { makeTrack, mockApi, type MockState } from '../test/mockApi'
import App from './App'

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'load')
  useSettingsStore.getState().reset()
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: false, focusedTrackId: null, scope: null })
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  useUiStore.getState().reset()
})
afterEach(() => vi.unstubAllGlobals())

const LIB = [
  makeTrack(1, { title: 'Uno', artist: 'Ana', album: 'Greatest Hits', genre: 'Pop', artwork_hash: 'a'.repeat(20) }),
  makeTrack(2, { title: 'Dos', artist: 'Ana', album: 'Greatest Hits', genre: 'Pop' }),
  makeTrack(3, { title: 'Tres', artist: 'Bob', album: 'Greatest Hits', genre: 'Rock' }),
  makeTrack(4, { title: 'Cuatro', artist: 'Ana', album: null, genre: null }),
  makeTrack(5, { title: 'Cinco', artist: 'Zoe', album: 'Solo', genre: 'Jazz' }),
]

async function start(tracks = LIB) {
  const state = mockApi({ tracks })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider>)
  await screen.findByRole('grid')
  return state
}
const nav = (name: RegExp) => userEvent.click(within(screen.getByRole('navigation', { name: 'Biblioteca' })).getByRole('button', { name }))
const calls = (state: MockState, path: string) => state.calls.filter((c) => c.url.pathname === path)

describe('E5 · Álbumes, Artistas y Géneros', () => {
  it('los grupos llegan paginados del servidor y respetan la identidad exacta', async () => {
    const state = await start()
    await nav(/^Álbumes/)
    const list = await screen.findByRole('list', { name: 'Álbumes' })
    await within(list).findByRole('button', { name: /Abrir Greatest Hits, Ana/ })
    expect(within(list).getByRole('button', { name: /Abrir Greatest Hits, Bob/ })).toBeInTheDocument()
    const items = within(list).getAllByRole('listitem')
    expect(within(items[items.length - 1]).getByRole('button', { name: /^Abrir Sin álbum/ })).toBeInTheDocument()
    expect(calls(state, '/api/library/albums').length).toBeGreaterThan(0)
    // No se pidió la biblioteca entera para agrupar en el cliente.
    expect(state.calls.some((c) => c.url.pathname === '/api/tracks' && Number(c.url.searchParams.get('limit')) > 200)).toBe(false)
  })

  it('abrir un álbum filtra por su identidad exacta y «volver» regresa a Álbumes', async () => {
    const state = await start()
    await nav(/^Álbumes/)
    await userEvent.click(await screen.findByRole('button', { name: /Abrir Greatest Hits, Ana/ }))
    expect(await screen.findByRole('heading', { name: 'Greatest Hits' })).toBeInTheDocument()
    await waitFor(() => expect(within(screen.getByRole('grid')).queryByText('Tres')).not.toBeInTheDocument())
    expect(within(screen.getByRole('grid')).getByText('Uno')).toBeInTheDocument()
    const last = calls(state, '/api/tracks').at(-1)!.url.searchParams
    expect([last.get('album_key'), last.get('album_artist_key')]).toEqual(['Greatest Hits', 'Ana'])
    await userEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Álbumes' }))
    expect(await screen.findByRole('list', { name: 'Álbumes' })).toBeInTheDocument()
    expect(useLibraryStore.getState().scope).toBeNull()
  })

  it('«Sin álbum» envía la clave vacía (no lista toda la biblioteca)', async () => {
    const state = await start()
    await nav(/^Álbumes/)
    await userEvent.click(await screen.findByRole('button', { name: /^Abrir Sin álbum/ }))
    await screen.findByRole('heading', { name: 'Sin álbum' })
    const last = calls(state, '/api/tracks').at(-1)!.url.searchParams
    expect(last.has('album_key')).toBe(true)
    expect(last.get('album_key')).toBe('')
    await waitFor(() => expect(within(screen.getByRole('grid')).getAllByRole('row').filter((r) => r.getAttribute('aria-rowindex') !== '1')).toHaveLength(1))
  })

  it('▶ en una tarjeta reproduce exactamente las canciones del grupo', async () => {
    await start()
    await nav(/^Artistas/)
    await userEvent.click(await screen.findByRole('button', { name: 'Reproducir Ana' }))
    await waitFor(() => expect(usePlayerStore.getState().queue.map((q) => q.id).sort()).toEqual(['t1', 't2', 't4']))
    expect(usePlayerStore.getState().source).toEqual({ kind: 'artist', label: 'Ana' })
  })

  it('Géneros muestra «Sin género» al final y abre con la clave exacta', async () => {
    const state = await start()
    await nav(/^Géneros/)
    const list = await screen.findByRole('list', { name: 'Géneros' })
    const items = await within(list).findAllByRole('listitem')
    expect(within(items[items.length - 1]).getByRole('button', { name: /^Abrir Sin género/ })).toBeInTheDocument()
    await userEvent.click(within(list).getByRole('button', { name: /^Abrir Jazz/ }))
    await screen.findByRole('heading', { name: 'Jazz' })
    expect(calls(state, '/api/tracks').at(-1)!.url.searchParams.get('genre_key')).toBe('Jazz')
  })
})

describe('E5 · filtros sin el tope de 500', () => {
  it('el filtro de artista busca y pagina en el servidor y aplica el valor elegido', async () => {
    const many = Array.from({ length: 620 }, (_, i) => makeTrack(i + 1, { title: `T${i}`, artist: `Artista ${String(i).padStart(3, '0')}` }))
    const state = await start(many)
    await userEvent.click(screen.getByRole('button', { name: 'Artista: todos' }))
    expect(await screen.findByText(/50 de 620/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Cargar más' }))
    expect(await screen.findByText(/100 de 620/)).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Buscar artistas' }), 'Artista 619')
    await userEvent.click(await screen.findByRole('menuitem', { name: /Artista 619/ }))
    await waitFor(() => expect(calls(state, '/api/tracks').at(-1)!.url.searchParams.get('artist')).toBe('Artista 619'))
    expect(calls(state, '/api/library/values').some((c) => c.url.searchParams.get('q') === 'Artista 619')).toBe(true)
  }, 12_000)
})

describe('E5 · responsive', () => {
  const media = (width: number) => vi.stubGlobal('matchMedia', (q: string) => {
    const max = Number(/max-width:\s*(\d+)/.exec(q)?.[1] ?? Infinity)
    return { matches: width <= max, media: q, addEventListener() {}, removeEventListener() {} }
  })

  it('móvil: lista de dos líneas, «Seleccionar» con casillas y acciones masivas', async () => {
    media(390)
    await start()
    const grid = screen.getByRole('grid')
    expect(within(grid).queryByRole('columnheader')).not.toBeInTheDocument()
    expect(within(grid).getAllByText('Ana · Greatest Hits').length).toBe(2)
    expect(within(grid).getAllByRole('button', { name: /^Más acciones para/ }).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'Seleccionar' }))
    const rows = within(grid).getAllByRole('row')
    await userEvent.click(rows[0])
    await userEvent.click(rows[1])
    const bar = await screen.findByRole('toolbar', { name: 'Acciones de la selección' })
    expect(within(bar).getByText('2')).toBeInTheDocument()
    await userEvent.click(within(bar).getByRole('button', { name: 'Al final la selección' }))
    expect(usePlayerStore.getState().queue).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Filtros' })).toBeInTheDocument()
  })

  it('tableta: las columnas que no caben se ocultan en pantalla sin cambiar las preferencias', async () => {
    media(900)
    // Solo el observador del contenedor de la tabla (role=grid) recibe anchos simulados.
    const watchers = new Map<Element, ResizeObserverCallback>()
    vi.stubGlobal('ResizeObserver', class { c: ResizeObserverCallback; constructor(c: ResizeObserverCallback) { this.c = c } observe(el: Element) { watchers.set(el, this.c) } unobserve() {} disconnect() {} })
    const cb = (entries: ResizeObserverEntry[], o: ResizeObserver) => watchers.get(screen.getByRole('grid'))?.(entries, o)
    const saved = structuredClone(useLibraryStore.getState().table.columnVisibility)
    await start()
    const headers = () => within(screen.getByRole('grid')).queryAllByRole('columnheader').map((h) => h.textContent)
    // Contenedor < 700 px (tableta con lateral): lista de dos líneas en lugar de scroll horizontal.
    act(() => cb([{ contentRect: { width: 560 } } as ResizeObserverEntry], {} as ResizeObserver))
    await waitFor(() => expect(headers()).toHaveLength(0))
    expect(screen.getByRole('grid').querySelector('.nz-mrow')).not.toBeNull()
    // 820 px: tabla con las columnas secundarias ocultas solo en pantalla.
    act(() => cb([{ contentRect: { width: 820 } } as ResizeObserverEntry], {} as ResizeObserver))
    await waitFor(() => expect(headers().length).toBeGreaterThan(0))
    expect(headers().join('|')).not.toMatch(/Modificado/)
    expect(useLibraryStore.getState().table.columnVisibility).toEqual(saved)
    act(() => cb([{ contentRect: { width: 1400 } } as ResizeObserverEntry], {} as ResizeObserver))
    await waitFor(() => expect(headers().join('|')).toMatch(/Modificado/))
  })
})

describe('E5 · cabecera con mosaico', () => {
  it('sin portadas no hay mosaico (solo velo); con pocas, se repiten las disponibles', async () => {
    await start(LIB.map((t) => ({ ...t, artwork_hash: null })))
    expect(document.querySelector('.nz-hero-mosaic')).toBeNull()
    expect(document.querySelector('.nz-hero-veil')).not.toBeNull()
  })

  it('con una sola portada cargada, el mosaico la reutiliza (sin otras URL)', async () => {
    await start()
    await waitFor(() => expect(document.querySelectorAll('.nz-hero-mosaic img')).toHaveLength(6))
    const srcs = new Set([...document.querySelectorAll('.nz-hero-mosaic img')].map((i) => i.getAttribute('src')))
    const tableSrcs = new Set([...screen.getByRole('grid').querySelectorAll('img')].map((i) => i.getAttribute('src')))
    expect(srcs.size).toBe(1)
    expect([...srcs].every((u) => tableSrcs.has(u))).toBe(true)
  })
})

describe('E5 · lateral', () => {
  it('Álbumes, Artistas y Géneros están disponibles; las colecciones, marcadas como próximamente', async () => {
    await start()
    const navEl = screen.getByRole('navigation', { name: 'Biblioteca' })
    expect(within(navEl).getByRole('button', { name: /^Álbumes$/ })).toBeInTheDocument()
    expect(within(navEl).getByRole('button', { name: /Favoritos.*próximamente/ })).toBeInTheDocument()
  })
})
