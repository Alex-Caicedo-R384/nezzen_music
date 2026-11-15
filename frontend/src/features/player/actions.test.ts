import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTrack } from '../../test/mockApi'
import { playFromCollection } from './actions'
import { usePlayerStore } from './playerStore'
import { useQueueMetaStore } from './queueMeta'

const p = () => usePlayerStore.getState()
const ids = () => p().queue.map((entry) => entry.id)
const upcoming = () => p().upcoming().map((uid) => p().queue.find((entry) => entry.uid === uid)!.id)
const query = { sort: 'modified_utc', order: 'desc' as const }

function pendingCollection() {
  let resolve!: (response: Response) => void
  const response = new Promise<Response>((done) => { resolve = done })
  vi.stubGlobal('fetch', vi.fn(() => response))
  return (body: unknown, status = 200) => resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
}

beforeEach(() => {
  p().reset()
  useQueueMetaStore.getState().clear()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('colección que llega mientras se edita la cola', () => {
  it.each([false, true])('conserva FIFO a continuación y el final de la cola (aleatorio=%s)', async (shuffle) => {
    const finish = pendingCollection()
    const loading = playFromCollection(makeTrack(2), query)
    const currentUid = p().currentUid
    p().report({ position: 37, duration: 200, status: 'playing' })
    if (shuffle) p().toggleShuffle()
    p().playNext(['x'])
    p().enqueue(['z'])
    p().playNext(['y'])

    finish({ ids: ['t1', 't2', 't3', 't4'], total: 4, truncated: false })
    await loading

    expect(ids()).toEqual(['t1', 't2', 'x', 'y', 't3', 't4', 'z'])
    expect(p().currentUid).toBe(currentUid)
    expect(p().position).toBe(37)
    expect(p().status).toBe('playing')
    expect(upcoming().slice(0, 2)).toEqual(['x', 'y'])
    expect(upcoming().at(-1)).toBe('z')
    expect(new Set(p().shuffleOrder).size).toBe(p().shuffleOrder.length)
  })

  it('añadir al final durante aleatorio respeta la prioridad de a continuación', () => {
    p().playCollection(['a', 'b', 'c'], 'a', { kind: 'library', label: 'Todas' })
    p().toggleShuffle()
    p().playNext(['x'])
    vi.spyOn(Math, 'random').mockReturnValue(0)
    p().enqueue(['z', 'w'])
    expect(upcoming()[0]).toBe('x')
    expect(upcoming().slice(-2)).toEqual(['z', 'w'])
  })

  it('conserva las ediciones del orden aleatorio mientras llega la colección', async () => {
    const finish = pendingCollection()
    const loading = playFromCollection(makeTrack(2), query)
    p().toggleShuffle()
    p().playNext(['x', 'y'])
    p().enqueue(['z', 'w'])
    p().moveUpcoming(p().queue.find((q) => q.id === 'y')!.uid, -1)
    p().moveUpcoming(p().queue.find((q) => q.id === 'w')!.uid, -1)
    expect(upcoming()).toEqual(['y', 'x', 'w', 'z'])
    finish({ ids: ['t1', 't2', 't3'], total: 3, truncated: false })
    await loading
    expect(upcoming().slice(0, 2)).toEqual(['y', 'x'])
    expect(upcoming().slice(-2)).toEqual(['w', 'z'])
  })

  it.each([false, true])('mover una siguiente al final durante la carga respeta su nueva posición (aleatorio=%s)', async (shuffle) => {
    const finish = pendingCollection()
    const loading = playFromCollection(makeTrack(2), query)
    if (shuffle) p().toggleShuffle()
    p().playNext(['x', 'y'])
    p().enqueue(['z', 'w'])
    p().moveUpcoming(p().queue.find((q) => q.id === 'x')!.uid, 2)
    expect(upcoming()).toEqual(['y', 'z', 'x', 'w'])
    finish({ ids: ['t1', 't2', 't3'], total: 3, truncated: false })
    await loading
    expect(upcoming()[0]).toBe('y')
    expect(upcoming().slice(-3)).toEqual(['z', 'x', 'w'])
  })

  it.each([false, true])('mover una canción del final a continuación durante la carga conserva su prioridad (aleatorio=%s)', async (shuffle) => {
    const finish = pendingCollection()
    const loading = playFromCollection(makeTrack(2), query)
    if (shuffle) p().toggleShuffle()
    p().playNext(['x'])
    p().enqueue(['z', 'w'])
    p().moveUpcoming(p().queue.find((q) => q.id === 'z')!.uid, -1)
    expect(upcoming()).toEqual(['z', 'x', 'w'])
    finish({ ids: ['t1', 't2', 't3'], total: 3, truncated: false })
    await loading
    expect(upcoming().slice(0, 2)).toEqual(['z', 'x'])
    expect(upcoming().at(-1)).toBe('w')
  })

  it.each(['clear', 'replace', 'reset'] as const)('ignora una respuesta tardía tras %s', async (action) => {
    const finish = pendingCollection()
    const loading = playFromCollection(makeTrack(2), query)
    if (action === 'clear') p().clear()
    else if (action === 'reset') p().reset()
    else p().replaceQueue(['otra'])
    finish({ ids: ['t1', 't2', 't3'], total: 3, truncated: false })
    await loading
    expect(ids()).toEqual(action === 'replace' ? ['otra'] : [])
  })

  it('informa el truncamiento sin presentar una colección parcial como completa', async () => {
    const finish = pendingCollection()
    const loading = playFromCollection(makeTrack(4), query)
    finish({ ids: ['t1', 't2', 't3'], total: 5, truncated: true })
    await loading
    expect(ids()).toEqual(['t4'])
    expect(p().wantsPlay).toBe(true)
    expect(p().status).toBe('loading')
    expect(p().queueNotice).toContain('5')
    expect(p().collectionLoading).toBe(false)
  })

  it('un fallo al obtener la colección deja la canción y explica la cola incompleta', async () => {
    const finish = pendingCollection()
    const loading = playFromCollection(makeTrack(2), query)
    expect(p().collectionLoading).toBe(true)
    finish({ detail: 'sin conexión' }, 503)
    await loading
    expect(ids()).toEqual(['t2'])
    expect(p().wantsPlay).toBe(true)
    expect(p().queueNotice).toMatch(/colección/i)
    expect(p().collectionLoading).toBe(false)
  })
})
