import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { ambientFromPixels } from '../features/library/ambient'
import { DEFAULT_TABLE, EMPTY_FILTERS, useLibraryStore } from '../features/library/libraryStore'
import { APPEARANCE_DEFAULTS, sanitizeAppearance, useSettingsStore } from '../features/settings/useSettingsStore'
import { makeTrack, mockApi } from '../test/mockApi'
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

beforeEach(() => {
  useSettingsStore.getState().reset()
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: false, focusedTrackId: null })
})

const openCenter = async () => userEvent.click(await screen.findByRole('button', { name: 'Estado del enriquecimiento' }))

describe('enriquecimiento automático', () => {
  it('prioriza las canciones pendientes visibles en la tabla', async () => {
    const tracks = [makeTrack(1), makeTrack(2), makeTrack(3, { enrichment_state: 'enriched' })]
    const state = mockApi({ tracks, folders: [folder] })
    renderApp()
    await within(await screen.findByRole('grid')).findByText('Canción 1')
    await waitFor(() => {
      const call = state.calls.find((c) => c.url.pathname === '/api/enrichment/auto/prioritize' && c.body && (c.body as { visible?: boolean }).visible)
      expect(call?.body).toMatchObject({ level: 'high', visible: true })
      expect(new Set((call?.body as { track_ids: string[] } | undefined)?.track_ids ?? [])).toEqual(new Set(['t1', 't2'])) // la enriquecida no
    })
  })

  it('la canción abierta en el panel de detalles pasa al frente de la cola', async () => {
    const state = mockApi({ tracks: [makeTrack(1), makeTrack(2)], folders: [folder] })
    renderApp()
    const grid = await screen.findByRole('grid')
    await userEvent.click((await within(grid).findByText('Canción 2')).closest('[role="row"]') as HTMLElement)
    await waitFor(() => expect(state.calls.some((c) => c.url.pathname === '/api/enrichment/auto/prioritize' && JSON.stringify(c.body) === JSON.stringify({ track_ids: ['t2'], level: 'high', visible: false }))).toBe(true))
  })

  it('actualiza solo las filas cambiadas, sin recargar páginas de la tabla', async () => {
    const state = mockApi({ tracks: [makeTrack(1), makeTrack(2)], folders: [folder] })
    const qc = renderApp()
    const grid = await screen.findByRole('grid')
    await within(grid).findByText('Canción 1')
    const pageLoads = () => state.calls.filter((c) => c.url.pathname === '/api/tracks').length
    const before = pageLoads()
    state.tracks = [{ ...state.tracks[0], title: 'Título real', title_is_provisional: false, enrichment_state: 'enriched', artist: 'Banda Sintética' }, state.tracks[1]]
    state.auto = { state: 'running', cursor: 1, updated_ids: ['t1'] }
    await qc.refetchQueries({ queryKey: ['enrichment-auto'] })
    expect(await within(grid).findByText('Título real')).toBeInTheDocument()
    expect(within(grid).getByText('Banda Sintética')).toBeInTheDocument()
    expect(state.calls.some((c) => c.url.pathname === '/api/tracks/by-ids' && c.url.searchParams.getAll('ids').join() === 't1')).toBe(true)
    expect(pageLoads()).toBe(before)
  })

  it('centro de estado: contadores, pausa, reanudar y vaciar cola', async () => {
    const state = mockApi({ tracks: [makeTrack(1), makeTrack(2, { enrichment_state: 'enriched' })], folders: [folder] })
    state.auto = { state: 'running', queued: { high: 1, medium: 0, low: 5 }, active: ['a.mp3'], session: { enriched: 1, failed: 0, skipped: 0, bytes: 3 * 1048576, budget: 268435456, budget_left: 265289728 } }
    renderApp()
    await openCenter()
    const center = await screen.findByRole('region', { name: 'Metadatos automáticos' })
    expect(within(center).getByRole('progressbar', { name: 'Progreso de la biblioteca' })).toHaveAttribute('aria-valuenow', '50')
    expect(within(center).getByText('Pendientes').nextSibling).toHaveTextContent('1')
    expect(within(center).getByText(/3\.0 MB de 256/)).toBeInTheDocument()
    await userEvent.click(within(center).getByRole('button', { name: /Pausar/ }))
    await waitFor(() => expect(state.calls.some((c) => c.url.pathname === '/api/enrichment/auto/pause' && c.method === 'POST')).toBe(true))
    expect(await within(center).findByRole('button', { name: /Reanudar/ })).toBeInTheDocument()
    await userEvent.click(within(center).getByRole('button', { name: 'Cancelar cola automática' }))
    await waitFor(() => expect(state.calls.some((c) => c.url.pathname === '/api/enrichment/auto/cancel')).toBe(true))
  })

  it('permite desactivar por completo el enriquecimiento automático', async () => {
    const state = mockApi({ tracks: [makeTrack(1)], folders: [folder] })
    renderApp()
    await openCenter()
    const sw = await screen.findByRole('switch', { name: 'Enriquecimiento automático' })
    expect(sw).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(sw)
    await waitFor(() => expect(state.calls.find((c) => c.url.pathname === '/api/enrichment/auto/settings')?.body).toEqual({ enabled: false }))
  })

  it('autorización por lote: muestra el volumen y no descarga sin confirmar', async () => {
    const state = mockApi({ tracks: [makeTrack(1), makeTrack(2)], folders: [folder] })
    state.needsAuth = [
      { id: 't1', title: 'Canción 1', size_bytes: 40 * 1048576, reason: 'Range ignorado' },
      { id: 't2', title: 'Canción 2', size_bytes: 400 * 1048576, reason: 'Etiquetas enormes' },
    ]
    renderApp()
    await openCenter()
    expect(await screen.findByText(/2 archivos necesitan descargarse completos/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Revisar archivos…' }))
    await waitFor(() => expect(state.calls.some((c) => c.url.pathname === '/api/enrichment/needs-authorization')).toBe(true))
    const authorize = await screen.findByRole('button', { name: /Autorizar 1 descarga \(40(\.0)? MB\)/ })
    expect(screen.getByText(/quedan excluidos por el límite/)).toBeInTheDocument()
    expect(state.calls.some((c) => c.url.pathname === '/api/enrichment' && c.method === 'POST')).toBe(false)
    await userEvent.click(authorize)
    await waitFor(() => expect(state.calls.find((c) => c.url.pathname === '/api/enrichment')?.body).toEqual({ track_ids: ['t1'], allow_large: true }))
  })
})

describe('completar toda la biblioteca', () => {
  it('muestra la estimación y no empieza sin confirmar', async () => {
    const state = mockApi({ tracks: [makeTrack(1), makeTrack(2), makeTrack(3, { enrichment_state: 'enriched' })], folders: [folder] })
    renderApp()
    await openCenter()
    await userEvent.click(await screen.findByRole('button', { name: /Completar metadatos de toda mi biblioteca/ }))
    const box = await screen.findByRole('group', { name: 'Confirmar completar biblioteca' })
    expect(await within(box).findByText(/Quedan/)).toHaveTextContent('Quedan 2 canciones sin metadatos')
    expect(box).toHaveTextContent(/Transferencia estimada: ~6\d\d(,\d)? KB/)
    expect(state.calls.some((c) => c.url.pathname === '/api/enrichment/auto/complete')).toBe(false)
    await userEvent.click(within(box).getByRole('button', { name: 'Confirmar y empezar' }))
    await waitFor(() => expect(state.calls.find((c) => c.url.pathname === '/api/enrichment/auto/complete')?.body).toEqual({ confirm: true }))
    expect(await screen.findByText(/Completando toda la biblioteca/)).toBeInTheDocument()
  })
})

describe('apariencia', () => {
  it('cambia tema, densidad y blur, y lo guarda en la cuenta', async () => {
    const state = mockApi({ tracks: [makeTrack(1)], folders: [folder] })
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: 'Configuración' }))
    const dialog = await screen.findByRole('dialog', { name: 'Apariencia' })
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Alto contraste' }))
    expect(document.documentElement.dataset.theme).toBe('contrast')
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Compacta' }))
    expect(document.documentElement.dataset.density).toBe('compact')
    await userEvent.click(within(within(dialog).getByRole('radiogroup', { name: 'Desenfoque del vidrio' })).getByRole('radio', { name: 'Intenso' }))
    expect(document.documentElement.style.getPropertyValue('--blur')).toBe('28px')
    const ambient = within(dialog).getByRole('radiogroup', { name: 'Fondo ambiental' })
    await userEvent.click(within(ambient).getByRole('radio', { name: 'Intenso' }))
    expect(document.documentElement.dataset.ambient).toBe('strong')
    await userEvent.click(within(ambient).getByRole('radio', { name: 'Desactivado' }))
    expect(document.documentElement.dataset.ambient).toBe('off')
    await waitFor(() => expect(state.prefs['ui.appearance']).toMatchObject({ theme: 'contrast', density: 'compact', blur: 'high', ambient: 'off' }), { timeout: 3000 })
  })

  it('aplica la apariencia guardada en SQLite al iniciar sesión', async () => {
    mockApi({ tracks: [makeTrack(1)], folders: [folder], prefs: { 'ui.appearance': { theme: 'light', accent: 'teal', density: 'comfortable' } } })
    renderApp()
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'))
    expect(document.documentElement.dataset.density).toBe('comfortable')
    expect(document.documentElement.style.getPropertyValue('--accent-h')).toBe('195')
  })

  it('valida preferencias de apariencia desconocidas o corruptas', () => {
    expect(sanitizeAppearance({ theme: 'neon' as never, blur: 'x' as never, sidebarWidth: 99999 })).toMatchObject({ theme: 'dark', blur: 'medium', sidebarWidth: 360 })
    expect(sanitizeAppearance(null)).toEqual({})
    // migración desde la versión con booleano
    expect(sanitizeAppearance({ ambient: true as never }).ambient).toBe('soft')
    expect(sanitizeAppearance({ ambient: false as never }).ambient).toBe('off')
    expect(sanitizeAppearance({ ambient: 'neon' as never }).ambient).toBe('soft')
    expect(APPEARANCE_DEFAULTS.theme).toBe('dark')
  })

  it('oculta y muestra paneles', async () => {
    mockApi({ tracks: [makeTrack(1)], folders: [folder] })
    renderApp()
    expect(await screen.findByRole('navigation', { name: 'Biblioteca' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Barra lateral' }))
    expect(screen.queryByRole('navigation', { name: 'Biblioteca' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Panel derecho' }))
    expect(screen.queryByRole('complementary', { name: 'Panel de detalles' })).not.toBeInTheDocument()
  })
})

describe('color ambiental', () => {
  const px = (rgb: [number, number, number], n = 16) => new Uint8ClampedArray(Array.from({ length: n }, () => [...rgb, 255]).flat())

  it('deriva un tono suave de una portada azul y otra rojiza', () => {
    const blue = ambientFromPixels(px([30, 60, 200]))!
    const red = ambientFromPixels(px([200, 40, 30]))!
    expect(blue.hue).toBeGreaterThan(220)
    expect(blue.hue).toBeLessThan(290)
    expect(red.hue < 60 || red.hue > 330).toBe(true)
    expect(blue.chroma).toBeLessThanOrEqual(0.11) // nunca saturado
  })

  it('ignora portadas en escala de grises', () => {
    expect(ambientFromPixels(px([128, 128, 128]))).toBeNull()
  })
})

describe('rendimiento y accesibilidad de la tabla', () => {
  it('con 5000 canciones solo monta las filas visibles', async () => {
    mockApi({ tracks: Array.from({ length: 5000 }, (_, i) => makeTrack(i + 1)), folders: [folder] })
    renderApp()
    const grid = await screen.findByRole('grid')
    await within(grid).findAllByText(/^Canción \d+$/, undefined, { timeout: 3000 })
    expect(grid).toHaveAttribute('aria-rowcount', '5001')
    expect(within(grid).getAllByRole('row').length).toBeLessThan(60)
  })

  it('controles con nombres accesibles y estados anunciados', async () => {
    mockApi({ tracks: [makeTrack(1)], folders: [folder] })
    renderApp()
    expect(await screen.findByRole('button', { name: 'Barra lateral' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('searchbox', { name: 'Buscar en la biblioteca' })).toBeInTheDocument()
    expect(screen.getByRole('contentinfo', { name: 'Reproductor' })).toBeInTheDocument()
    const sort = await screen.findByRole('button', { name: 'Título: ordenar' })
    expect(sort).toBeInTheDocument()
  })
})
