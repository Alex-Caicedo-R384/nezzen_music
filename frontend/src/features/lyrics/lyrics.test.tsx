import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeLyrics, makeTrack, mockApi } from '../../test/mockApi'
import { usePlayerStore } from '../player/playerStore'
import { useQueueMetaStore } from '../player/queueMeta'
import { LyricsContent } from './LyricsContent'
import { useLyrics } from './useLyrics'

function setup(children = <LyricsContent accountId="alice" trackId="t1" />) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const view = render(<QueryClientProvider client={qc}>{children}</QueryClientProvider>)
  return { qc, ...view }
}

const synced = () => makeLyrics('t1', {
  synced: true, source: 'lrc_file', content: '[00:01]Primera\n[00:02.50]Segunda\n[00:02.50]Otra voz\n[00:05]Final',
  lines: [{ time_ms: 1000, text: 'Primera' }, { time_ms: 2500, text: 'Segunda' }, { time_ms: 2500, text: 'Otra voz' }, { time_ms: 5000, text: 'Final' }],
})

function SaveWhileLoading() {
  const { query, save } = useLyrics('alice', 't1')
  return <><p>{query.data?.content ?? 'Cargando caché'}</p><button onClick={() => save.mutate({ content: 'Manual nueva', format: 'text' })}>Guardar manual mientras consulta</button></>
}

beforeEach(() => {
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
  useQueueMetaStore.getState().prime([makeTrack(1), makeTrack(2)])
})
afterEach(() => vi.unstubAllGlobals())

describe('letras E2', () => {
  it('muestra texto sin sincronizar y conserva sus saltos sin interpretar HTML', async () => {
    mockApi({ lyrics: { t1: makeLyrics('t1', { content: 'Primera línea\n<script>texto</script>' }) } })
    setup()
    expect(await screen.findByText('Texto sin sincronizar')).toBeInTheDocument()
    expect(screen.getByTestId('lyrics-text')).toHaveTextContent('<script>texto</script>')
    expect(screen.getByTestId('lyrics-text').textContent).toBe('Primera línea\n<script>texto</script>')
    expect(document.querySelector('script')).toBeNull()
  })

  it('destaca marcas repetidas siguiendo seek, pausa y velocidad; el clic usa el desfase', async () => {
    const state = mockApi({ lyrics: { t1: synced() } })
    usePlayerStore.getState().playCollection(['t1'], 't1', { kind: 'library', label: 'x' })
    setup()
    const second = await screen.findByRole('button', { name: 'Ir a 0:02: Segunda' })
    const other = screen.getByRole('button', { name: 'Ir a 0:02: Otra voz' })
    act(() => usePlayerStore.getState().report({ position: 2.5 }))
    expect(second).toHaveAttribute('aria-current', 'true')
    expect(other).toHaveAttribute('aria-current', 'true')
    act(() => { usePlayerStore.getState().pause(); usePlayerStore.getState().setTrackSpeed('t1', 2) })
    expect(second).toHaveAttribute('aria-current', 'true')
    act(() => usePlayerStore.getState().seek(1.5))
    expect(second).not.toHaveAttribute('aria-current')
    fireEvent.change(screen.getByLabelText('Desfase de letras (ms)'), { target: { value: '500' } })
    fireEvent.blur(screen.getByLabelText('Desfase de letras (ms)'))
    await waitFor(() => expect(state.lyrics.t1.offset_ms).toBe(500))
    await userEvent.click(second)
    expect(usePlayerStore.getState().position).toBe(3)
    expect(usePlayerStore.getState().wantsPlay).toBe(false)
  })

  it('no permite seek al consultar la canción seleccionada que no está reproduciéndose', async () => {
    mockApi({ lyrics: { t1: synced() } })
    setup()
    expect(await screen.findByRole('button', { name: 'Ir a 0:01: Primera' })).toBeDisabled()
    expect(usePlayerStore.getState().queue).toEqual([])
  })

  it('resuelve not_loaded una sola vez para dos superficies visibles de la misma pista', async () => {
    const state = mockApi({ lyricsRefresh: { t1: synced() } })
    setup(<><LyricsContent accountId="alice" trackId="t1" /><LyricsContent accountId="alice" trackId="t1" expanded /></>)
    expect(await screen.findAllByText('Sincronizada por línea')).toHaveLength(2)
    expect(state.calls.filter((c) => c.url.pathname.endsWith('/lyrics/refresh'))).toHaveLength(1)
  })

  it.each(['none', 'error'] as const)('no reintenta automáticamente el estado %s y permite reintento explícito', async (status) => {
    const state = mockApi({ lyrics: { t1: makeLyrics('t1', { status, content: null, source: 'none', error: status === 'error' ? 'No se pudo leer Drive' : null }) }, lyricsRefresh: { t1: synced() } })
    setup()
    expect(await screen.findByText(status === 'none' ? 'Sin letras disponibles' : 'No se pudo leer Drive')).toBeInTheDocument()
    expect(state.calls.filter((c) => c.url.pathname.endsWith('/lyrics/refresh'))).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Volver a buscar letras' }))
    expect(await screen.findByText('Sincronizada por línea')).toBeInTheDocument()
    expect(state.calls.filter((c) => c.url.pathname.endsWith('/lyrics/refresh'))).toHaveLength(1)
  })

  it('un error de lectura mantiene las letras previas de esa misma pista', async () => {
    mockApi({ lyrics: { t1: makeLyrics('t1', { status: 'error', content: 'Letra conservada', error: 'Drive no responde' }) } })
    setup()
    expect(await screen.findByText('Letra conservada')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Drive no responde')
  })

  it('cambiar pista elimina de inmediato las letras anteriores mientras carga la nueva', async () => {
    const state = mockApi({ lyrics: { t1: makeLyrics('t1', { content: 'Letra anterior' }), t2: makeLyrics('t2', { content: 'Letra nueva' }) } })
    const baseFetch = globalThis.fetch
    let complete!: () => void
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/tracks/t2/lyrics') await new Promise<void>((resolve) => { complete = resolve })
      return baseFetch(input, init)
    })
    const { rerender, qc } = setup()
    await screen.findByText('Letra anterior')
    rerender(<QueryClientProvider client={qc}><LyricsContent accountId="alice" trackId="t2" /></QueryClientProvider>)
    expect(screen.queryByText('Letra anterior')).not.toBeInTheDocument()
    await act(async () => complete())
    expect(await screen.findByText('Letra nueva')).toBeInTheDocument()
    expect(state.lyrics.t1.content).toBe('Letra anterior')
  })

  it('requiere confirmación para escribir en Drive sin guardar una copia local', async () => {
    const state = mockApi({ lyrics: { t1: makeLyrics('t1', { content: 'Original' }) }, lyricsRefresh: { t1: synced() } })
    setup()
    await screen.findByText('Original')
    await userEvent.click(screen.getByRole('button', { name: 'Importar o corregir letra' }))
    fireEvent.change(screen.getByLabelText('Contenido de la letra'), { target: { value: 'Corrección local' } })
    await userEvent.click(screen.getByRole('button', { name: 'Revisar letra para Drive' }))
    expect(state.lyrics.t1.content).toBe('Original')
    await userEvent.click(await screen.findByRole('button', { name: 'Confirmar y guardar en Drive' }))
    await waitFor(() => expect(screen.getByTestId('lyrics-text')).toHaveTextContent('Corrección local'))
    expect(state.lyrics.t1.source).toBe('embedded')
    expect(state.calls.some((c) => c.method === 'PUT' && c.url.pathname.endsWith('/lyrics'))).toBe(false)
  })

  it('un LRC rechazado conserva el editor y las letras previas sin sobrescribirlas', async () => {
    const state = mockApi({ lyrics: { t1: makeLyrics('t1', { content: 'Original' }) }, lyricsSaveError: 'LRC sin marcas válidas' })
    setup()
    await screen.findByText('Original')
    await userEvent.click(screen.getByRole('button', { name: 'Importar o corregir letra' }))
    fireEvent.change(screen.getByLabelText('Contenido de la letra'), { target: { value: '[99:xx]Inválido' } })
    await userEvent.click(screen.getByText('Opciones de formato'))
    await userEvent.selectOptions(screen.getByLabelText('Formato de letra'), 'lrc')
    await userEvent.click(screen.getByRole('button', { name: 'Revisar letra para Drive' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('LRC sin marcas válidas')
    expect(screen.getByLabelText('Contenido de la letra')).toHaveValue('[99:xx]Inválido')
    expect(state.lyrics.t1.content).toBe('Original')
  })

  it('importa un TXT local y rechaza archivos de más de 128 KiB antes de enviarlos', async () => {
    const state = mockApi({ lyrics: { t1: makeLyrics('t1') } })
    setup()
    await screen.findByText('Letra de prueba')
    await userEvent.click(screen.getByRole('button', { name: 'Importar o corregir letra' }))
    const input = screen.getByLabelText('Importar archivo TXT o LRC')
    await userEvent.upload(input, new File(['Texto importado'], 'letra.txt', { type: 'text/plain' }))
    await waitFor(() => expect(screen.getByLabelText('Contenido de la letra')).toHaveValue('Texto importado'))
    await userEvent.upload(input, new File(['a'.repeat(128 * 1024 + 1)], 'grande.lrc', { type: 'text/plain' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('128 KiB')
    expect(state.calls.filter((c) => c.method === 'PUT' && c.url.pathname.endsWith('/lyrics'))).toHaveLength(0)
  })

  it('rechaza bytes UTF-8 inválidos sin sustituir caracteres ni perder el borrador', async () => {
    const state = mockApi({ lyrics: { t1: makeLyrics('t1') } })
    setup()
    await screen.findByText('Letra de prueba')
    await userEvent.click(screen.getByRole('button', { name: 'Importar o corregir letra' }))
    fireEvent.change(screen.getByLabelText('Contenido de la letra'), { target: { value: 'Borrador que debe conservarse' } })
    const invalid = new File([new Uint8Array([0x43, 0x61, 0x66, 0xe9])], 'letra.txt', { type: 'text/plain' })
    await userEvent.upload(screen.getByLabelText('Importar archivo TXT o LRC'), invalid)
    expect(await screen.findByRole('alert')).toHaveTextContent('UTF-8')
    expect(screen.getByLabelText('Contenido de la letra')).toHaveValue('Borrador que debe conservarse')
    expect(state.calls.filter((c) => c.method === 'PUT' && c.url.pathname.endsWith('/lyrics'))).toHaveLength(0)
  })

  it('importa UTF-8 con BOM sin añadirlo al borrador', async () => {
    mockApi({ lyrics: { t1: makeLyrics('t1') } })
    setup()
    await screen.findByText('Letra de prueba')
    await userEvent.click(screen.getByRole('button', { name: 'Importar o corregir letra' }))
    const file = new File([new Uint8Array([0xef, 0xbb, 0xbf, 0x43, 0x61, 0x66, 0xc3, 0xa9])], 'letra.txt', { type: 'text/plain' })
    await userEvent.upload(screen.getByLabelText('Importar archivo TXT o LRC'), file)
    await waitFor(() => expect(screen.getByLabelText('Contenido de la letra')).toHaveValue('Café'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    ['UTF-16LE', [0xff, 0xfe, 0x43, 0x00, 0x61, 0x00, 0x66, 0x00, 0xe9, 0x00]],
    ['UTF-16BE', [0xfe, 0xff, 0x00, 0x43, 0x00, 0x61, 0x00, 0x66, 0x00, 0xe9]],
  ] as const)('importa %s con BOM igual que el lector de LRC del backend', async (_encoding, data) => {
    mockApi({ lyrics: { t1: makeLyrics('t1') } })
    setup()
    await screen.findByText('Letra de prueba')
    await userEvent.click(screen.getByRole('button', { name: 'Importar o corregir letra' }))
    await userEvent.upload(screen.getByLabelText('Importar archivo TXT o LRC'), new File([new Uint8Array(data)], 'letra.txt', { type: 'text/plain' }))
    await waitFor(() => expect(screen.getByLabelText('Contenido de la letra')).toHaveValue('Café'))
  })

  it('comparte ajustes entre superficies y los guarda en la cuenta', async () => {
    const state = mockApi({ lyrics: { t1: synced() } })
    setup(<><LyricsContent accountId="alice" trackId="t1" /><LyricsContent accountId="alice" trackId="t1" expanded /></>)
    await screen.findAllByText('Sincronizada por línea')
    const settings = screen.getAllByText('Ajustes de letras')
    await userEvent.click(settings[0])
    await userEvent.selectOptions(screen.getAllByLabelText('Fuente de letras')[0], 'serif')
    await waitFor(() => expect(state.prefs['lyrics.settings']).toMatchObject({ font: 'serif', size: 20, align: 'center', autoScroll: true }))
    expect(screen.getAllByLabelText('Fuente de letras')[1]).toHaveValue('serif')
  })

  it('el scroll manual suspende el seguimiento hasta pulsar Seguir canción', async () => {
    mockApi({ lyrics: { t1: synced() } })
    usePlayerStore.getState().playCollection(['t1'], 't1', { kind: 'library', label: 'x' })
    setup()
    await screen.findByText('Sincronizada por línea')
    const region = screen.getByRole('region', { name: 'Texto de la letra' })
    fireEvent.wheel(region)
    const follow = screen.getByRole('button', { name: 'Seguir canción' })
    expect(follow).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(follow)
    expect(follow).toHaveAttribute('aria-pressed', 'true')
    expect(within(region).getAllByRole('button')).toHaveLength(4)
  })

  it('una consulta inicial tardía no pisa la corrección manual guardada después', async () => {
    mockApi({ lyrics: { t1: makeLyrics('t1', { content: 'Caché antigua' }) } })
    const baseFetch = globalThis.fetch
    let complete!: () => void
    let started = false
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/tracks/t1/lyrics' && (!init?.method || init.method === 'GET')) {
        const old = await baseFetch(input, init)
        started = true
        await new Promise<void>((resolve) => { complete = resolve })
        return old
      }
      return baseFetch(input, init)
    })
    const { qc } = setup(<SaveWhileLoading />)
    await waitFor(() => expect(started).toBe(true))
    await userEvent.click(screen.getByRole('button', { name: 'Guardar manual mientras consulta' }))
    expect(await screen.findByText('Manual nueva')).toBeInTheDocument()
    await act(async () => complete())
    await waitFor(() => expect(qc.getQueryState(['lyrics', 'alice', 't1'])?.fetchStatus).toBe('idle'))
    expect(screen.getByText('Manual nueva')).toBeInTheDocument()
    expect(screen.queryByText('Caché antigua')).not.toBeInTheDocument()
  })

  it('guardar en la pista anterior no publica el resultado en la cuenta y pista nuevas', async () => {
    mockApi({ lyrics: { t1: makeLyrics('t1', { content: 'Original' }), t2: makeLyrics('t2', { content: 'Otra cuenta' }) } })
    const baseFetch = globalThis.fetch
    let complete!: () => void
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/tracks/t1/edit/confirm' && init?.method === 'POST') {
        const saved = await baseFetch(input, init)
        await new Promise<void>((resolve) => { complete = resolve })
        return saved
      }
      return baseFetch(input, init)
    })
    const { qc, rerender } = setup()
    await screen.findByText('Original')
    await userEvent.click(screen.getByRole('button', { name: 'Importar o corregir letra' }))
    fireEvent.change(screen.getByLabelText('Contenido de la letra'), { target: { value: 'Edición anterior' } })
    await userEvent.click(screen.getByRole('button', { name: 'Revisar letra para Drive' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Confirmar y guardar en Drive' }))
    rerender(<QueryClientProvider client={qc}><LyricsContent accountId="bob" trackId="t2" /></QueryClientProvider>)
    await screen.findByText('Otra cuenta')
    await act(async () => complete())
    await waitFor(() => expect(qc.getQueryData<{ content: string }>(['lyrics', 'alice', 't1'])?.content).toBe('Edición anterior'))
    expect(screen.getByText('Otra cuenta')).toBeInTheDocument()
    expect(screen.queryByText('Edición anterior')).not.toBeInTheDocument()
  })

  it('reduced motion usa scroll instantáneo y no anuncia cada línea como región viva', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('prefers-reduced-motion'), addEventListener() {}, removeEventListener() {} }))
    mockApi({ lyrics: { t1: synced() } })
    usePlayerStore.getState().playCollection(['t1'], 't1', { kind: 'library', label: 'x' })
    setup()
    await screen.findByText('Sincronizada por línea')
    const region = screen.getByRole('region', { name: 'Texto de la letra' })
    const scroll = vi.spyOn(region, 'scrollTo')
    act(() => usePlayerStore.getState().report({ position: 2.5 }))
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'auto' }))
    expect(region).not.toHaveAttribute('aria-live')
  })

  it('normaliza preferencias antiguas y no las reutiliza al cambiar de cuenta', async () => {
    const state = mockApi({ lyrics: { t1: synced() }, prefs: { 'lyrics.settings': { font: 'desconocida', size: 999, align: 'diagonal', autoScroll: false } } })
    const { qc, rerender } = setup()
    await screen.findByText('Sincronizada por línea')
    await waitFor(() => expect(screen.getByLabelText('Tamaño de letras')).toHaveValue('40'))
    expect(screen.getByLabelText('Fuente de letras')).toHaveValue('sans')
    state.prefs['lyrics.settings'] = { font: 'mono', size: 16, align: 'left', autoScroll: true }
    rerender(<QueryClientProvider client={qc}><LyricsContent accountId="bob" trackId="t1" /></QueryClientProvider>)
    await waitFor(() => expect(screen.getByLabelText('Fuente de letras')).toHaveValue('mono'))
    expect(screen.getByLabelText('Tamaño de letras')).toHaveValue('16')
  })
})
