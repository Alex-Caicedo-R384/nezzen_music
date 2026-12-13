import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TABLE, EMPTY_FILTERS, useLibraryStore } from '../features/library/libraryStore'
import { usePlayerStore } from '../features/player/playerStore'
import { useQueueMetaStore } from '../features/player/queueMeta'
import { decodeQueue, encodeQueue } from '../features/player/usePlayerPersistence'
import { useUiStore } from '../features/player/uiStore'
import { useSettingsStore } from '../features/settings/useSettingsStore'
import { makeTrack, mockApi } from '../test/mockApi'
import type { Track } from '../types/api'
import App from './App'

function renderApp() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <App />
    </QueryClientProvider>,
  )
  return qc
}

const folder = { id: 'f1', source: 'google_drive', external_id: 'F', name: 'Música', path: 'Mi unidad/Música', enabled: true, status: 'available', status_checked_utc: null, last_scan_utc: null, last_scan_status: 'completed', created_utc: null, track_count: 3, missing_count: 0 }
const audio = () => screen.getByTestId('nz-audio') as HTMLAudioElement
/** modified_utc creciente: con el orden por defecto (modificado ↓) la tabla muestra tN…t1. */
const tracks = (n: number, over: (i: number) => Partial<Track> = () => ({})) =>
  Array.from({ length: n }, (_, i) => makeTrack(i + 1, { duration_ms: 200_000, modified_utc: new Date(Date.UTC(2026, 0, 1) + (i + 1) * 3_600_000).toISOString(), ...over(i + 1) }))
const P = () => usePlayerStore.getState()
const ids = () => P().queue.map((q) => q.id)
const bar = () => screen.getByRole('contentinfo', { name: 'Reproductor' })

beforeEach(() => {
  useSettingsStore.getState().reset()
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: false, focusedTrackId: null, locate: null, reveal: false })
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  useUiStore.setState({ rightTab: 'details', detailsDrawer: false, queueDrawer: false })
})
afterEach(() => vi.unstubAllGlobals())

async function rowOf(title: string) {
  const grid = await screen.findByRole('grid')
  return (await within(grid).findByText(title, { selector: 'p span' })).closest('[role="row"]') as HTMLElement
}

describe('E1 · cola automática', () => {
  it('doble clic: la cola es TODA la colección en el orden de la tabla y empieza en la elegida', async () => {
    mockApi({ tracks: tracks(6), folders: [folder] })
    renderApp()
    await userEvent.dblClick(await rowOf('Canción 4'))
    // orden vigente: modificado ↓ → t6, t5, t4, t3, t2, t1
    await waitFor(() => expect(ids()).toEqual(['t6', 't5', 't4', 't3', 't2', 't1']))
    expect(P().current()?.id).toBe('t4')
    expect(P().source?.label).toBe('Todas las canciones')
    expect(document.querySelectorAll('audio')).toHaveLength(1)
    expect(audio().getAttribute('src')).toBe('/api/tracks/t4/stream')
    act(() => P().next())
    expect(P().current()?.id).toBe('t3') // siguiente en orden normal
    act(() => P().prev())
    expect(P().current()?.id).toBe('t4') // historial
  })

  it('respeta la vista filtrada y el orden de álbum al iniciar; cambiar filtros después no altera la cola', async () => {
    const all = tracks(6, (i) => ({ album: i % 2 ? 'Evolve' : 'Mareas', track_number: 7 - i }))
    mockApi({ tracks: all, folders: [folder] })
    renderApp()
    act(() => useLibraryStore.getState().setFilter('album', ['Evolve']))
    act(() => useLibraryStore.getState().setTable({ sorting: [{ id: 'track_number', desc: false }] }))
    await userEvent.dblClick(await rowOf('Canción 3'))
    await waitFor(() => expect(ids()).toEqual(['t5', 't3', 't1'])) // pistas 2, 4, 6 del álbum
    expect(P().source).toEqual({ kind: 'album', label: 'Álbum «Evolve»' })
    act(() => useLibraryStore.getState().clearFilters())
    act(() => useLibraryStore.getState().setTable({ sorting: [{ id: 'title', desc: true }] }))
    await screen.findByText('Canción 6', { selector: 'p span' })
    expect(ids()).toEqual(['t5', 't3', 't1'])
  })

  it('modo de cola manual: el doble clic solo inserta esa canción', async () => {
    mockApi({ tracks: tracks(3), folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    act(() => P().setQueueMode('manual'))
    await userEvent.dblClick(await rowOf('Canción 2'))
    expect(ids()).toEqual(['t2'])
  })

  it('el enriquecimiento posterior actualiza título y artista de canciones ya en la cola', async () => {
    const state = mockApi({ tracks: tracks(2), folders: [folder] })
    const qc = renderApp()
    await userEvent.dblClick(await rowOf('Canción 1'))
    await waitFor(() => expect(within(bar()).getByText('Canción 1')).toBeInTheDocument())
    state.tracks = [{ ...state.tracks[0], title: 'Título real', artist: 'Banda real', enrichment_state: 'enriched' }, state.tracks[1]]
    state.auto = { state: 'running', cursor: 1, updated_ids: ['t1'] }
    await qc.refetchQueries({ queryKey: ['enrichment-auto'] })
    expect(await within(bar()).findByText('Título real')).toBeInTheDocument()
    expect(within(bar()).getByText('Banda real')).toBeInTheDocument()
  })

  it('cambiar de vista o buscar no interrumpe ni altera la reproducción', async () => {
    mockApi({ tracks: tracks(4), folders: [folder] })
    renderApp()
    await userEvent.dblClick(await rowOf('Canción 2'))
    await waitFor(() => expect(ids()).toHaveLength(4))
    const snapshot = JSON.stringify(P().queue)
    await userEvent.click(screen.getByRole('button', { name: /Álbumes/ }))
    await userEvent.click(screen.getByRole('button', { name: /Todas las canciones/ }))
    await userEvent.keyboard('{Control>}k{/Control}')
    await userEvent.type(await screen.findByRole('combobox', { name: 'Buscar en toda la biblioteca' }), 'Canción 3')
    await userEvent.keyboard('{Escape}')
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filtrar la tabla por texto' }), 'zz')
    expect(JSON.stringify(P().queue)).toBe(snapshot)
    expect(P().current()?.id).toBe('t2')
    expect(audio().getAttribute('src')).toBe('/api/tracks/t2/stream')
  })
})

describe('E1 · búsqueda global', () => {
  it('Ctrl+K muestra coincidencias de toda la biblioteca (sin acentos) y resaltadas', async () => {
    mockApi({ tracks: tracks(5, (i) => ({ title: i === 2 ? 'Rise Up' : i === 4 ? 'Réquiem' : `Canción ${i}`, artist: i === 5 ? 'Sunrise' : 'Banda' })), folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    await userEvent.keyboard('{Control>}k{/Control}')
    const input = await screen.findByRole('combobox', { name: 'Buscar en toda la biblioteca' })
    await userEvent.type(input, 'rise')
    const list = await screen.findByRole('listbox', { name: 'Resultados' })
    expect(await within(list).findByText('2 coincidencias')).toBeInTheDocument()
    expect(within(list).getAllByRole('option')).toHaveLength(2)
    expect(list.querySelectorAll('mark')[0]).toHaveTextContent('Rise')
    await userEvent.clear(input)
    await userEvent.type(input, 'REQUIEM')
    expect(await within(list).findByText('1 coincidencia')).toBeInTheDocument()
  })

  it('un clic localiza, selecciona y resalta la fila sin filtrar la tabla ni reproducir', async () => {
    const state = mockApi({ tracks: tracks(400, (i) => ({ title: i === 3 ? 'Rise Up' : `Canción ${i}` })), folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    await userEvent.keyboard('{Control>}k{/Control}')
    await userEvent.type(await screen.findByRole('combobox', { name: 'Buscar en toda la biblioteca' }), 'rise')
    await userEvent.click(await screen.findByRole('option', { name: /Rise Up/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    // posición calculada por el backend (397 de 400, fuera de la primera página visible)
    await waitFor(() => expect(state.calls.some((c) => c.url.pathname === '/api/tracks/t3/position')).toBe(true))
    const row = await rowOf('Rise Up')
    await waitFor(() => expect(row).toHaveAttribute('aria-selected', 'true'))
    expect(row).toHaveAttribute('data-flash', 'true')
    expect(screen.getByRole('grid')).toHaveAttribute('aria-rowcount', '401') // ninguna fila eliminada
    expect(useLibraryStore.getState().focusedTrackId).toBe('t3')
    expect(P().queue).toEqual([]) // no reproduce ni toca la cola
    expect(audio().getAttribute('src')).toBeNull()
  })

  it('si los filtros ocultan la canción, la revela temporalmente sin cambiar los filtros guardados', async () => {
    mockApi({ tracks: tracks(5, (i) => ({ extension: i === 1 ? 'flac' : 'mp3', title: i === 1 ? 'Oculta' : `Canción ${i}` })), folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    act(() => useLibraryStore.getState().setFilter('formats', ['mp3']))
    await waitFor(() => expect(screen.queryByText('Oculta', { selector: 'p span' })).not.toBeInTheDocument())
    await userEvent.keyboard('{Control>}k{/Control}')
    await userEvent.type(await screen.findByRole('combobox', { name: 'Buscar en toda la biblioteca' }), 'oculta')
    await screen.findByRole('option', { name: /Oculta/ })
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByText(/Mostrando todas las canciones para localizar/)).toBeInTheDocument()
    await waitFor(async () => expect(await rowOf('Oculta')).toHaveAttribute('aria-selected', 'true'))
    expect(useLibraryStore.getState().filters.formats).toEqual(['mp3']) // filtros intactos
    await userEvent.click(screen.getByRole('button', { name: 'Volver a mis filtros' }))
    await waitFor(() => expect(screen.queryByText('Oculta', { selector: 'p span' })).not.toBeInTheDocument())
  })

  it('el resaltado temporal al localizar desaparece y conserva la selección', async () => {
    mockApi({ tracks: tracks(2), folders: [folder] })
    renderApp()
    const row = await rowOf('Canción 1')
    act(() => useLibraryStore.getState().requestLocate('t1'))
    await waitFor(() => expect(row).toHaveAttribute('data-flash', 'true'))
    await waitFor(() => expect(row).not.toHaveAttribute('data-flash'), { timeout: 3200 })
    expect(row).toHaveAttribute('aria-selected', 'true')
    expect(useLibraryStore.getState().focusedTrackId).toBe('t1')
    expect(P().queue).toEqual([])
  })

  it('Mayús+Intro en un resultado reproduce con la biblioteca completa como contexto', async () => {
    mockApi({ tracks: tracks(4, (i) => ({ title: i === 2 ? 'Rise Up' : `Canción ${i}` })), folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    act(() => useLibraryStore.getState().setFilter('formats', ['flac'])) // la vista filtrada no es el contexto
    await userEvent.keyboard('{Control>}k{/Control}')
    await userEvent.type(await screen.findByRole('combobox', { name: 'Buscar en toda la biblioteca' }), 'rise')
    await screen.findByRole('option', { name: /Rise Up/ })
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}')
    await waitFor(() => expect(ids()).toEqual(['t4', 't3', 't2', 't1']))
    expect(P().current()?.id).toBe('t2')
  })
})

describe('E1 · aleatorio, repetición e historial (store)', () => {
  const ALL = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  it('aleatorio recorre todo el ciclo sin repetir, conserva la actual y «Anterior» usa el historial', () => {
    P().playCollection(ALL, 'c', { kind: 'library', label: 'x' })
    P().toggleShuffle()
    expect(P().current()?.id).toBe('c')
    const played = ['c']
    for (let i = 0; i < 7; i++) {
      P().next()
      played.push(P().current()!.id)
    }
    expect(new Set(played).size).toBe(8) // ninguna repetida antes de completar el ciclo
    P().prev()
    expect(P().current()!.id).toBe(played[6])
    P().prev()
    expect(P().current()!.id).toBe(played[5])
  })
  it('fin del ciclo: sin repetición se detiene; repetir cola crea un ciclo aleatorio nuevo', () => {
    P().playCollection(['a', 'b', 'c'], 'a', { kind: 'library', label: 'x' })
    P().toggleShuffle()
    P().next()
    P().next()
    P().next(true)
    expect(P().wantsPlay).toBe(false)
    P().cycleRepeat() // all
    const last = P().current()!.id
    P().next(true)
    expect(P().current()!.id).not.toBe(last)
    const cycle = [P().current()!.id]
    P().next()
    cycle.push(P().current()!.id)
    P().next()
    cycle.push(P().current()!.id)
    expect(new Set(cycle).size).toBe(3)
  })
  it('desactivar aleatorio vuelve al orden normal desde la canción actual', () => {
    P().playCollection(ALL, 'a', { kind: 'library', label: 'x' })
    P().toggleShuffle()
    P().next()
    P().next()
    const cur = P().current()!.id
    P().toggleShuffle()
    expect(P().current()!.id).toBe(cur) // no se pierde la actual
    if (cur !== 'h') {
      P().next()
      expect(P().current()!.id).toBe(ALL[ALL.indexOf(cur) + 1])
    }
  })
  it('repetir canción y repetir cola en orden normal', () => {
    P().playCollection(['a', 'b'], 'b', { kind: 'library', label: 'x' })
    P().next(true)
    expect(P().wantsPlay).toBe(false)
    P().cycleRepeat()
    P().next(true)
    expect(P().current()!.id).toBe('a')
    P().cycleRepeat() // one
    const n = P().seekRequest?.n ?? 0
    P().next(true)
    expect(P().current()!.id).toBe('a')
    expect(P().seekRequest?.n).toBe(n + 1)
  })
  it('«a continuación» tiene prioridad sin destruir la continuación (también en aleatorio)', () => {
    P().playCollection(['a', 'b', 'c', 'd'], 'a', { kind: 'library', label: 'x' })
    P().playNext(['x'])
    P().playNext(['y'])
    const idOf = (u: string) => P().queue.find((q) => q.uid === u)!.id
    expect(P().upcoming().slice(0, 2).map(idOf)).toEqual(['x', 'y'])
    P().next()
    expect(P().current()!.id).toBe('x')
    P().next()
    expect(P().current()!.id).toBe('y')
    P().next()
    expect(P().current()!.id).toBe('b') // la colección continúa
    P().toggleShuffle()
    P().playNext(['z'])
    P().next()
    expect(P().current()!.id).toBe('z')
  })
  it('añadir al final, quitar y reordenar las próximas', () => {
    P().playCollection(['a', 'b', 'c'], 'a', { kind: 'library', label: 'x' })
    P().enqueue(['z'])
    expect(ids()).toEqual(['a', 'b', 'c', 'z'])
    P().moveUpcoming(P().queue[3].uid, -2)
    expect(ids()).toEqual(['a', 'z', 'b', 'c'])
    P().remove(P().queue[0].uid) // la actual: pasa a la siguiente
    expect(P().current()!.id).toBe('z')
  })
})

describe('E1 · persistencia', () => {
  it('codifica colas de miles de IDs de forma compacta y las restaura con el mismo estado', () => {
    const many = Array.from({ length: 5000 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`)
    P().playCollection(many, many[2500], { kind: 'library', label: 'Todas las canciones' })
    P().toggleShuffle()
    P().next()
    const enc = encodeQueue()
    expect(JSON.stringify(enc).length).toBeLessThan(400 * 1024)
    const idOf = (u: string) => P().queue.find((q) => q.uid === u)!.id
    const order = P().shuffleOrder.map(idOf)
    const cur = P().current()!.id
    P().reset()
    P().hydrate({ ...decodeQueue(enc)!, shuffle: true })
    expect(P().queue).toHaveLength(5000)
    expect(P().current()!.id).toBe(cur)
    expect(P().shuffleOrder.map(idOf)).toEqual(order)
    expect(P().wantsPlay).toBe(false)
  })
  it('migra el formato de cola anterior (instantáneas) a IDs', () => {
    const d = decodeQueue({ items: [{ uid: 'u1', id: 't1', title: 'viejo' }, { uid: 'u2', id: 't2', title: 'viejo' }], currentUid: 'u2', position: 12, shuffleOrder: [] })!
    expect(d.queue!.map((q) => q.id)).toEqual(['t1', 't2'])
    expect(d.currentUid).toBe('u2')
  })
  it('restaura la cola guardada en la cuenta sin reproducir', async () => {
    mockApi({ tracks: tracks(2), folders: [folder], prefs: { 'player.queue': { v: 2, ids: ['t1', 't2'], manual: [], current: 1, shuffleOrder: [], pendingManual: [], history: [0], position: 42, source: { kind: 'library', label: 'Todas las canciones' } }, 'player.settings': { volume: 0.4, muted: false, repeat: 'all', shuffle: false, defaultSpeed: 1.25, queueMode: 'auto' } } })
    renderApp()
    await waitFor(() => expect(P().hydrated).toBe(true))
    expect(ids()).toEqual(['t1', 't2'])
    expect(P().current()?.id).toBe('t2')
    expect(P().position).toBe(42)
    expect(P().wantsPlay).toBe(false)
    expect(audio().volume).toBeCloseTo(0.4)
    expect(audio().playbackRate).toBe(1.25)
    expect(await within(bar()).findByText('Canción 2')).toBeInTheDocument() // metadatos por ID
  })
  it('persiste los cambios con debounce y al cerrar sesión no queda nada en memoria', async () => {
    const state = mockApi({ tracks: tracks(2), folders: [folder] })
    renderApp()
    await waitFor(() => expect(P().hydrated).toBe(true))
    act(() => P().playCollection(['t1', 't2'], 't1', { kind: 'library', label: 'x' }))
    await waitFor(() => expect((state.prefs['player.queue'] as { ids: string[] })?.ids).toEqual(['t1', 't2']), { timeout: 3000 })
    await userEvent.click(screen.getByRole('button', { name: /Cuenta/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Cerrar sesión/ }))
    await waitFor(() => expect(P().queue).toEqual([]))
  })
})

describe('reproductor (regresión Entrega D)', () => {
  it('controles: siguiente, seek, volumen, silencio y detener', async () => {
    mockApi({ tracks: tracks(3), folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    act(() => P().playCollection(['t1', 't2', 't3'], 't1', { kind: 'library', label: 'x' }))
    await userEvent.click(within(bar()).getByRole('button', { name: 'Siguiente' }))
    expect(audio().getAttribute('src')).toBe('/api/tracks/t2/stream')
    act(() => P().report({ duration: 200 }))
    const seekBar = within(bar()).getByRole('slider', { name: 'Posición de la canción' })
    seekBar.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 28, right: 200, bottom: 28, x: 0, y: 0, toJSON() {} })
    fireEvent.pointerDown(seekBar, { clientX: 120, button: 0, pointerType: 'mouse' })
    fireEvent.pointerUp(seekBar, { clientX: 120, pointerType: 'mouse' })
    expect(audio().currentTime).toBe(120)
    fireEvent.change(within(bar()).getByRole('slider', { name: 'Volumen' }), { target: { value: '0.3' } })
    expect(audio().volume).toBeCloseTo(0.3)
    await userEvent.click(within(bar()).getByRole('button', { name: 'Silenciar' }))
    expect(audio().muted).toBe(true)
    await userEvent.click(within(bar()).getByRole('button', { name: 'Detener' }))
    expect(P().wantsPlay).toBe(false)
  })

  it('atajos de teclado (ignorados al escribir)', async () => {
    mockApi({ tracks: tracks(3), folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    act(() => P().playCollection(['t1', 't2', 't3'], 't1', { kind: 'library', label: 'x' }))
    await userEvent.keyboard(' ')
    expect(P().wantsPlay).toBe(false)
    await userEvent.keyboard('m')
    expect(P().muted).toBe(true)
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
    expect(P().current()?.id).toBe('t2')
    await userEvent.click(screen.getByRole('searchbox', { name: 'Filtrar la tabla por texto' }))
    await userEvent.keyboard('m')
    expect(P().muted).toBe(true)
  })

  it('error de Google: diagnóstico claro y reintento', async () => {
    const state = mockApi({ tracks: tracks(2), folders: [folder], streamStatus: 401 })
    renderApp()
    await userEvent.dblClick(await rowOf('Canción 1'))
    fireEvent.error(audio())
    expect(await screen.findByRole('alert')).toHaveTextContent('La autorización de Google caducó')
    state.streamStatus = 206
    await userEvent.click(within(bar()).getByRole('button', { name: 'Reproducir' }))
    expect(P().reloadNonce).toBe(1)
    await waitFor(() => expect(P().status).toBe('playing'))
  })

  it('formato no compatible: no se intenta reproducir', async () => {
    mockApi({ tracks: [makeTrack(1, { extension: 'opus' as Track['extension'] })], folders: [folder] })
    HTMLMediaElement.prototype.canPlayType = () => ''
    renderApp()
    await userEvent.dblClick(await rowOf('Canción 1'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Este navegador no reproduce archivos .opus')
    HTMLMediaElement.prototype.canPlayType = (t: string) => (/mpeg|flac|wav|mp4|ogg/.test(t) ? 'probably' : '') as CanPlayTypeResult
  })

  it('velocidad por canción aplicada y guardada', async () => {
    const state = mockApi({ tracks: tracks(2), folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    act(() => P().playCollection(['t1', 't2'], 't1', { kind: 'library', label: 'x' }))
    await userEvent.click(within(bar()).getByRole('button', { name: /Velocidad: 1,0×/ }))
    await userEvent.click(within(await screen.findByRole('group', { name: 'Velocidad de esta canción' })).getByRole('button', { name: '1,5×' }))
    expect(audio().playbackRate).toBe(1.5)
    expect(audio().preservesPitch).toBe(true)
    act(() => P().next())
    expect(audio().playbackRate).toBe(1)
    await waitFor(() => expect(state.prefs['player.speeds']).toEqual({ t1: 1.5 }), { timeout: 3000 })
  })

  it('panel de cola: fuente, secciones y acciones', async () => {
    mockApi({ tracks: tracks(3), folders: [folder] })
    renderApp()
    await userEvent.dblClick(await rowOf('Canción 3'))
    await waitFor(() => expect(ids()).toHaveLength(3))
    act(() => P().playNext(['t1']))
    await userEvent.click(within(bar()).getByRole('button', { name: 'Cola' }))
    const panel = await screen.findByRole('region', { name: 'Cola de reproducción' })
    expect(within(panel).getByText('A continuación (añadidas por ti)')).toBeInTheDocument()
    expect(within(panel).getByText(/Después · Todas las canciones/)).toBeInTheDocument()
    await userEvent.click(await within(panel).findByRole('button', { name: 'Quitar Canción 2 de la cola' }))
    expect(ids()).not.toContain('t2')
    await userEvent.click(within(panel).getByRole('button', { name: /Limpiar cola/ }))
    expect(P().queue).toEqual([])
  })

  it('en pantallas estrechas los detalles se abren en un drawer accesible', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width: 1023px'), media: q, addEventListener() {}, removeEventListener() {} }))
    mockApi({ tracks: tracks(2), folders: [folder] })
    renderApp()
    await userEvent.click(await rowOf('Canción 2'))
    const drawer = await screen.findByRole('dialog', { name: 'Detalles de la canción' })
    await userEvent.click(await within(drawer).findByRole('button', { name: /Reproducir ahora/ }))
    expect(P().current()?.id).toBe('t2')
  })
})
