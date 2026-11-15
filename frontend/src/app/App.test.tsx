import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TABLE, EMPTY_FILTERS, useLibraryStore } from '../features/library/libraryStore'
import { useSettingsStore } from '../features/settings/useSettingsStore'
import { ALICE, makeTrack, mockApi } from '../test/mockApi'
import App from './App'

function renderApp() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <App />
    </QueryClientProvider>,
  )
}

const folder = { id: 'f1', source: 'google_drive', external_id: 'F', name: 'Música', path: 'Mi unidad/Música', enabled: true, status: 'available', status_checked_utc: null, last_scan_utc: '2026-03-01T10:00:00Z', last_scan_status: 'completed', created_utc: null, track_count: 3, missing_count: 0 }

beforeEach(() => {
  useSettingsStore.getState().reset()
  useLibraryStore.setState({ filters: EMPTY_FILTERS, table: DEFAULT_TABLE, hydrated: false, focusedTrackId: null })
  window.history.replaceState(null, '', '/')
})

describe('shell', () => {
  beforeEach(() => void mockApi())

  it('muestra las vistas de la barra lateral y cambia de vista', async () => {
    renderApp()
    expect(await screen.findByRole('button', { name: /Todas las canciones/ })).toHaveAttribute('aria-current', 'page')
    await userEvent.click(screen.getByRole('button', { name: /Álbumes/ }))
    expect(screen.getByRole('heading', { name: 'Álbumes' })).toBeInTheDocument()
  })

  it('el panel de detalles ya no muestra el estado del sistema', async () => {
    renderApp()
    const panel = await screen.findByRole('complementary', { name: 'Panel de detalles' })
    expect(within(panel).queryByText(/Backend conectado|Sistema/)).not.toBeInTheDocument()
  })

  it('informa si el backend no está disponible', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })))
    renderApp()
    expect(await screen.findByText(/No se pudo contactar con el backend local/)).toBeInTheDocument()
  })

  it('cambia el tema y lo aplica al documento', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Cambiar tema' })
    await userEvent.click(screen.getByRole('button', { name: 'Cambiar tema' }))
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('los controles del reproductor siguen deshabilitados (Entrega D)', async () => {
    renderApp()
    expect(await screen.findByRole('button', { name: 'Siguiente' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Reproducir' })).toBeDisabled()
  })

  it('limita el ancho de la barra lateral', () => {
    useSettingsStore.getState().setSidebarWidth(9999)
    expect(useSettingsStore.getState().sidebarWidth).toBe(360)
  })
})

describe('biblioteca', () => {
  it('estado vacío invita a elegir carpetas', async () => {
    mockApi()
    renderApp()
    expect(await screen.findByText('Tu biblioteca está vacía')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Elegir carpetas' }))
    expect(await screen.findByRole('heading', { name: 'Carpetas' })).toBeInTheDocument()
  })

  it('muestra un estado de carga y luego las filas reales', async () => {
    mockApi({ tracks: [makeTrack(1), makeTrack(2)], folders: [folder] })
    renderApp()
    expect(screen.getByRole('status')).toHaveTextContent('Cargando…')
    const grid = await screen.findByRole('grid', { name: 'Canciones' })
    expect(await within(grid).findByText('Canción 1')).toBeInTheDocument()
    expect(within(grid).getAllByText('Título provisional · nombre de archivo')).toHaveLength(2)
    expect(within(grid).getAllByRole('img', { name: 'Sin portada' })).toHaveLength(2) // nunca portadas simuladas
  })

  it('virtualiza: no renderiza miles de filas', async () => {
    const tracks = Array.from({ length: 5000 }, (_, i) => makeTrack(i))
    const state = mockApi({ tracks, folders: [folder] })
    renderApp()
    const grid = await screen.findByRole('grid', { name: 'Canciones' })
    await within(grid).findByText(/Canción \d+/, undefined, { timeout: 2000 }).catch(() => null)
    await waitFor(() => expect(within(grid).getAllByRole('row').length).toBeGreaterThan(5))
    expect(within(grid).getAllByRole('row').length).toBeLessThan(80)
    expect(grid).toHaveAttribute('aria-rowcount', '5001')
    // solo se pidió la página visible a SQLite
    expect(state.calls.filter((c) => c.url.pathname === '/api/tracks').every((c) => c.url.searchParams.get('limit') === '200')).toBe(true)
  })

  it('ordena por fecha de modificación (más reciente primero) por defecto y cambia de orden en el servidor', async () => {
    const state = mockApi({ tracks: [makeTrack(1, { title: 'Antigua' }), makeTrack(20, { title: 'Reciente' })], folders: [folder] })
    renderApp()
    const grid = await screen.findByRole('grid')
    await within(grid).findByText('Reciente')
    const first = state.calls.find((c) => c.url.pathname === '/api/tracks')!
    expect(first.url.searchParams.get('sort')).toBe('modified_utc')
    expect(first.url.searchParams.get('order')).toBe('desc')
    expect(screen.getByRole('columnheader', { name: /Modificado/ })).toHaveAttribute('aria-sort', 'descending')
    await userEvent.click(screen.getByRole('button', { name: 'Modificado: ordenar' }))
    await waitFor(() => expect(state.calls.some((c) => c.url.searchParams.get('order') === 'asc' && c.url.searchParams.get('sort') === 'modified_utc')).toBe(true))
    await userEvent.click(screen.getByRole('button', { name: 'Título: ordenar' }))
    await waitFor(() => expect(state.calls.some((c) => c.url.searchParams.get('sort') === 'title')).toBe(true))
  })

  it('oculta, muestra y restaura columnas, y guarda las preferencias en el backend', async () => {
    const state = mockApi({ tracks: [makeTrack(1)], folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    expect(screen.getByRole('columnheader', { name: /Artista/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Configurar columnas' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Artista' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Género' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('columnheader', { name: /Artista/ })).not.toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /Género/ })).toBeInTheDocument()
    await waitFor(() => expect((state.prefs['library.table'] as { columnVisibility: Record<string, boolean> })?.columnVisibility?.artist).toBe(false), { timeout: 2000 })
    await userEvent.click(screen.getByRole('button', { name: 'Configurar columnas' }))
    await userEvent.click(screen.getByRole('button', { name: /Restaurar columnas/ }))
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('columnheader', { name: /Artista/ })).toBeInTheDocument()
  })

  it('reordena columnas desde el menú', async () => {
    mockApi({ tracks: [makeTrack(1)], folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    await userEvent.click(screen.getByRole('button', { name: 'Configurar columnas' }))
    await userEvent.click(screen.getByRole('button', { name: 'Bajar Artista' }))
    const order = useLibraryStore.getState().table.columnOrder
    expect(order.indexOf('album')).toBeLessThan(order.indexOf('artist'))
  })

  it('restaura preferencias guardadas en SQLite al iniciar', async () => {
    mockApi({
      tracks: [makeTrack(1)],
      folders: [folder],
      prefs: { 'library.table': { ...DEFAULT_TABLE, sorting: [{ id: 'title', desc: false }], columnVisibility: { artist: false } } },
    })
    renderApp()
    await screen.findByRole('grid')
    expect(screen.queryByRole('columnheader', { name: /Artista/ })).not.toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /Título/ })).toHaveAttribute('aria-sort', 'ascending')
  })

  it('selección: clic, Ctrl+clic y Mayús+clic; muestra detalles en el panel', async () => {
    mockApi({ tracks: [1, 2, 3, 4].map((i) => makeTrack(i, { modified_utc: `2026-01-0${i}T00:00:00Z` })), folders: [folder] })
    const user = userEvent.setup()
    renderApp()
    const grid = await screen.findByRole('grid')
    const row = async (t: string) => (await within(grid).findByText(t)).closest('[role="row"]') as HTMLElement
    await user.click(await row('Canción 4'))
    expect(await row('Canción 4')).toHaveAttribute('aria-selected', 'true')
    // La ruta vive en la sección plegable «Archivo» del inspector.
    const panel = screen.getByRole('complementary', { name: 'Panel de detalles' })
    await user.click(await within(panel).findByRole('button', { name: /Archivo/ }))
    expect(await within(panel).findByText('Música/Canción 4.mp3')).toBeInTheDocument()
    await user.keyboard('{Shift>}')
    await user.click(await row('Canción 2'))
    await user.keyboard('{/Shift}')
    expect(within(grid).getAllByRole('row', { selected: true })).toHaveLength(3)
    expect(screen.getByText('seleccionadas')).toBeInTheDocument()
    await user.keyboard('{Control>}')
    await user.click(await row('Canción 3'))
    await user.keyboard('{/Control}')
    expect(within(grid).getAllByRole('row', { selected: true })).toHaveLength(2)
  })

  it('filtro de texto de la tabla con debounce y contador; limpiar filtros', async () => {
    const state = mockApi({ tracks: [makeTrack(1, { title: 'Luna' }), makeTrack(2, { title: 'Sol' })], folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    const before = state.calls.filter((c) => c.url.pathname === '/api/tracks').length
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filtrar la tabla por texto' }), 'lun')
    expect(await screen.findByText('1 resultado')).toBeInTheDocument()
    const searches = state.calls.filter((c) => c.url.pathname === '/api/tracks').slice(before)
    expect(searches.map((c) => c.url.searchParams.get('q')).filter(Boolean)).toEqual(['lun']) // una sola petición tras el debounce
    await userEvent.click(screen.getByRole('button', { name: /Limpiar filtros/ }))
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Filtrar la tabla por texto' })).toHaveValue(''))
  })

  it('filtra por formato combinable', async () => {
    const state = mockApi({ tracks: [makeTrack(1), makeTrack(2, { extension: 'flac', title: 'Hi-Fi' })], folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    await userEvent.click(within(screen.getByRole('toolbar', { name: 'Filtros' })).getByRole('button', { name: /Formato/ }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /FLAC/ }))
    await waitFor(() => expect(state.calls.some((c) => c.url.searchParams.getAll('format').includes('flac'))).toBe(true))
    expect(await screen.findByText('1 resultado')).toBeInTheDocument()
  })

  it('filtra por tipo de letra (mejorada por palabra)', async () => {
    const state = mockApi({ tracks: [makeTrack(1)], folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    await userEvent.click(within(screen.getByRole('toolbar', { name: 'Filtros' })).getByRole('button', { name: /Letras/ }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /Mejorada \(por palabra\)/ }))
    await waitFor(() => expect(state.calls.some((c) => c.url.searchParams.getAll('lyrics').includes('enhanced'))).toBe(true))
  })

  it('muestra error si la biblioteca no carga', async () => {
    mockApi({ failTracks: true, folders: [folder] })
    renderApp()
    expect(await screen.findByText('No se pudo cargar la biblioteca')).toBeInTheDocument()
  })
})

describe('inicio de sesión con Google', () => {
  it('sin sesión muestra la bienvenida con permisos y privacidad (sin login falso)', async () => {
    mockApi({ session: null })
    renderApp()
    const btn = await screen.findByRole('link', { name: 'Continuar con Google' })
    expect(btn).toHaveAttribute('href', '/api/auth/google/start?profile=developer')
    expect(screen.getByText('Ver y descargar tus archivos de Google Drive (solo lectura).')).toBeInTheDocument()
    expect(screen.getByText(/Nunca puede modificar, mover ni borrar/)).toBeInTheDocument()
    expect(screen.queryByRole('grid')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Política de privacidad' }))
    expect(await screen.findByRole('dialog', { name: 'Privacidad' })).toHaveTextContent('Nezzen no tiene servidores propios')
  })

  it('si no hay ningún cliente OAuth, el botón está deshabilitado y Community figura como pendiente', async () => {
    mockApi({ session: null, providers: [
      { profile: 'community', available: false, reason: 'El cliente OAuth comunitario aún no está registrado ni distribuido.', access_mode: null },
      { profile: 'developer', available: false, reason: 'Faltan credenciales.', access_mode: null },
    ] })
    renderApp()
    expect(await screen.findByRole('button', { name: 'Continuar con Google' })).toBeDisabled()
    expect(screen.getByText(/Community \(pendiente\):/)).toBeInTheDocument()
  })

  it('Community es el botón principal cuando está distribuido; avisa si falta la verificación', async () => {
    mockApi({ session: null, providers: [
      { profile: 'community', available: true, reason: null, access_mode: 'picker', verified: false },
      { profile: 'developer', available: true, reason: null, access_mode: 'full' },
    ] })
    renderApp()
    expect(await screen.findByRole('link', { name: 'Continuar con Google' })).toHaveAttribute('href', '/api/auth/google/start?profile=community')
    expect(screen.getByText('Acceder solo a los archivos y carpetas que elijas en Google Drive.')).toBeInTheDocument()
    expect(screen.getByText(/Google no ha verificado esta aplicación/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Usar credenciales de desarrollador' })).toBeInTheDocument()
  })

  it('muestra la cancelación devuelta por el backend y limpia la URL', async () => {
    window.history.replaceState(null, '', '/?auth=cancelled&reason=access_denied')
    mockApi({ session: null })
    renderApp()
    expect(await screen.findByRole('alert')).toHaveTextContent('Cancelaste la autorización')
    expect(window.location.search).toBe('')
  })

  it('reenvía code/state al backend (redirección a la raíz) con cabecera anti-CSRF', async () => {
    window.history.replaceState(null, '', '/?code=abc&state=xyz')
    const state = mockApi({ session: null })
    renderApp()
    expect(await screen.findByRole('heading', { name: 'Carpetas' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Sesión iniciada con Google')
    const call = state.calls.find((c) => c.url.pathname === '/api/auth/google/complete')!
    expect(call.body).toEqual({ code: 'abc', state: 'xyz' })
    expect(window.location.search).toBe('')
  })

  it('menú de cuenta: cerrar sesión vuelve a la bienvenida', async () => {
    mockApi()
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: 'Cuenta: alice@example.com' }))
    expect(screen.getByText('Acceso de solo lectura a Drive · Developer')).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /Cambiar de cuenta/ })).toHaveAttribute('href', '/api/auth/google/start?profile=developer&mode=switch')
    await userEvent.click(screen.getByRole('menuitem', { name: /Cerrar sesión/ }))
    expect(await screen.findByRole('link', { name: 'Continuar con Google' })).toBeInTheDocument()
  })

  it('eliminar datos locales pide confirmación explícita', async () => {
    const state = mockApi()
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: 'Cuenta: alice@example.com' }))
    await userEvent.click(screen.getByRole('menuitem', { name: /Eliminar datos locales/ }))
    const dialog = await screen.findByRole('dialog', { name: /Eliminar los datos locales/ })
    expect(dialog).toHaveTextContent('No se borra nada de Google Drive')
    expect(state.calls.some((c) => c.url.pathname === '/api/auth/account')).toBe(false)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Eliminar datos' }))
    await waitFor(() => expect(state.calls.some((c) => c.url.pathname === '/api/auth/account' && c.method === 'DELETE')).toBe(true))
    expect(await screen.findByRole('link', { name: 'Continuar con Google' })).toBeInTheDocument()
  })

  it('una sesión caducada (401) devuelve a la bienvenida', async () => {
    const state = mockApi({ tracks: [makeTrack(1)], folders: [folder] })
    renderApp()
    await screen.findByRole('grid')
    state.session = null
    await userEvent.click(screen.getByRole('button', { name: 'Modificado: ordenar' }))
    expect(await screen.findByRole('link', { name: 'Continuar con Google' })).toBeInTheDocument()
  })
})

describe('carpetas', () => {
  it('modo completo: explorador de Drive y carpetas con confirmación al quitar', async () => {
    mockApi({ folders: [folder] })
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: /^Carpetas/ }))
    expect(await screen.findByText('Mi unidad/Música')).toBeInTheDocument()
    expect(screen.getByText(/Conectado como/)).toHaveTextContent('alice@example.com')
    expect(screen.getByRole('button', { name: /Añadir carpeta/ })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Quitar Música' }))
    expect(await screen.findByRole('dialog', { name: /¿Quitar «Música»\?/ })).toHaveTextContent('No se borra nada en Google Drive')
  })

  it('modo Picker (drive.file): se elige con el selector de Google', async () => {
    mockApi({ session: { ...ALICE, access_mode: 'picker' } })
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: /^Carpetas/ }))
    expect(await screen.findByRole('link', { name: /Elegir en Google Drive/ })).toHaveAttribute('href', '/api/auth/google/start?mode=pick')
    expect(screen.queryByRole('button', { name: /Añadir carpeta/ })).not.toBeInTheDocument()
    expect(screen.getByText(/Solo lo que elijas \(drive.file\)/)).toBeInTheDocument()
  })
})

describe('Entrega C: metadatos y portadas', () => {
  const HASH = 'a'.repeat(64)
  const enrichedTrack = makeTrack(1, {
    title: 'Título real', title_is_provisional: false, provisional_title: 'Canción 1', enrichment_state: 'enriched',
    artist: 'Artista', album: 'Disco', album_artist: 'Banda', artwork_state: 'present', artwork_hash: HASH,
    track_number: 3, track_total: 12, bitrate_kbps: 320, sample_rate_hz: 44100, bits_per_sample: 16, channels: 2, codec: 'mp3',
  })

  it('la tabla muestra la portada real (carga diferida) y la genérica si no hay', async () => {
    mockApi({ tracks: [enrichedTrack, makeTrack(2)], folders: [folder] })
    renderApp()
    const grid = await screen.findByRole('grid')
    const img = await within(grid).findByRole('img', { name: 'Portada de Disco' })
    expect(img).toHaveAttribute('loading', 'lazy')
    expect(img.getAttribute('src')).toBe(`/api/tracks/t1/artwork?size=thumb&v=${HASH.slice(0, 16)}`)
    expect(within(grid).getByRole('img', { name: 'Sin portada' })).toBeInTheDocument()
    fireEvent.error(img)
    expect(await within(grid).findAllByRole('img', { name: 'Sin portada' })).toHaveLength(2) // fallo de carga → genérica
  })

  it('menú contextual: obtener información de una canción, de las seleccionadas y del álbum', async () => {
    const state = mockApi({ tracks: [makeTrack(1, { parent_external_id: 'P' }), makeTrack(2), { ...enrichedTrack, id: 't9' }], folders: [folder] })
    const user = userEvent.setup()
    renderApp()
    const grid = await screen.findByRole('grid')
    const row = (t: string) => within(grid).getAllByText(t, { selector: 'p span' })[0].closest('[role="row"]') as HTMLElement
    await within(grid).findAllByText('Canción 1', { selector: 'p span' })
    fireEvent.contextMenu(row('Canción 1'))
    await user.click(await screen.findByRole('menuitem', { name: /Obtener información de esta canción/ }))
    await waitFor(() => expect(state.calls.find((c) => c.url.pathname === '/api/enrichment')?.body).toEqual({ track_ids: ['t1'] }))
    state.enrich = null
    await user.click(row('Canción 1'))
    await user.keyboard('{Control>}')
    await user.click(row('Canción 2'))
    await user.keyboard('{/Control}')
    fireEvent.contextMenu(row('Canción 2'))
    await user.click(await screen.findByRole('menuitem', { name: /de las 2 seleccionadas/ }))
    await waitFor(() => expect(state.calls.filter((c) => c.url.pathname === '/api/enrichment').at(-1)?.body).toEqual({ track_ids: ['t1', 't2'] }))
    state.enrich = null
    await user.keyboard('{Escape}')
    fireEvent.contextMenu(row('Título real'))
    await user.click(await screen.findByRole('menuitem', { name: /del álbum «Disco»/ }))
    await waitFor(() => expect(state.calls.filter((c) => c.url.pathname === '/api/enrichment').at(-1)?.body).toEqual({ album: { album: 'Disco', album_artist: 'Banda' } }))
  })

  it('indicador: progreso, cancelación y autorización explícita de descargas completas', async () => {
    const state = mockApi({ tracks: [makeTrack(1)], folders: [folder] })
    state.enrich = { id: 'e1', status: 'running', total: 4, done: 1, enriched: 1, skipped: 0, failed: 0, bytes_read: 300000, current: 'Canción 1.mp3', needs_authorization: [], errors: [], updated_ids: [], message: null, allow_large: false }
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: 'Estado del enriquecimiento' }))
    expect(screen.getByRole('progressbar', { name: 'Progreso' })).toHaveAttribute('aria-valuenow', '25')
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(state.calls.some((c) => c.url.pathname === '/api/enrichment/current/cancel')).toBe(true))
  })

  it('pide autorización antes de descargar archivos completos', async () => {
    const state = mockApi({ tracks: [makeTrack(1)], folders: [folder] })
    state.enrich = { id: 'e1', status: 'completed', total: 1, done: 1, enriched: 0, skipped: 0, failed: 0, bytes_read: 0, current: null,
      needs_authorization: [{ id: 't1', title: 'Canción 1', size_bytes: 9 * 1048576, reason: 'Google Drive no aceptó la lectura parcial (Range)' }], errors: [], updated_ids: [], message: null, allow_large: false }
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: 'Estado del enriquecimiento' }))
    expect(screen.getByText(/necesita descargarse completo/)).toBeInTheDocument()
    expect(state.calls.some((c) => c.url.pathname === '/api/enrichment' && c.method === 'POST')).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: /Autorizar descarga de 9\.0 MB/ }))
    await waitFor(() => expect(state.calls.find((c) => c.url.pathname === '/api/enrichment')?.body).toEqual({ track_ids: ['t1'], allow_large: true }))
  })

  it('detalles: portada grande, diferencia provisional → real y datos técnicos', async () => {
    mockApi({ tracks: [enrichedTrack], folders: [folder] })
    renderApp()
    const grid = await screen.findByRole('grid')
    await userEvent.click((await within(grid).findByText('Título real')).closest('[role="row"]') as HTMLElement)
    const panel = screen.getByRole('complementary', { name: 'Panel de detalles' })
    const big = await within(panel).findByRole('img', { name: 'Portada de Disco' })
    expect(big.getAttribute('src')).toContain('size=large')
    expect(within(panel).getByLabelText('Cambio de título')).toHaveTextContent('Canción 1')
    expect(within(panel).getByText('3 de 12')).toBeInTheDocument()
    // Calidad de audio: insignias y mosaicos con los datos reales.
    const quality = within(panel).getByRole('region', { name: 'Calidad de audio' })
    for (const v of ['MP3', '320 kbps', '44,1 kHz', '16 bit', 'Estéreo']) expect(within(quality).getByText(v)).toBeInTheDocument()
    expect(within(panel).getByRole('list', { name: 'Calidad de audio' })).toHaveTextContent('MP3')
    expect(within(panel).queryByText('Sin pérdida')).not.toBeInTheDocument() // MP3: no se inventa
    expect(within(panel).getByRole('button', { name: /Volver a leer etiquetas/ })).toBeInTheDocument()
  })

  it('actualiza las filas sin recargar cuando el enriquecimiento informa cambios', async () => {
    const state = mockApi({ tracks: [makeTrack(1)], folders: [folder] })
    state.enrich = { id: 'e1', status: 'running', total: 1, done: 0, enriched: 0, skipped: 0, failed: 0, bytes_read: 0, current: 'x', needs_authorization: [], errors: [], updated_ids: [], message: null, allow_large: false }
    renderApp()
    const grid = await screen.findByRole('grid')
    await within(grid).findByText('Canción 1')
    state.tracks = [{ ...state.tracks[0], title: 'Título leído', title_is_provisional: false, enrichment_state: 'enriched' }]
    state.enrich = { ...state.enrich, status: 'completed', done: 1, enriched: 1, updated_ids: ['t1'] }
    expect(await within(grid).findByText('Título leído', undefined, { timeout: 3000 })).toBeInTheDocument()
  })
})
