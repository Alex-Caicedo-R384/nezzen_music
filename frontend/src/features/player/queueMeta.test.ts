import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTrack } from '../../test/mockApi'
import type { Track } from '../../types/api'

let requests: string[][]
let replies: ((response: Response) => void)[]
let ensureMeta: typeof import('./queueMeta')['ensureMeta']
let useQueueMetaStore: typeof import('./queueMeta')['useQueueMetaStore']

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  ;({ ensureMeta, useQueueMetaStore } = await import('./queueMeta'))
  requests = []
  replies = []
  vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://127.0.0.1:5173')
    if (url.pathname !== '/api/tracks/by-ids') throw new Error(`Petición inesperada: ${url.pathname}`)
    requests.push(url.searchParams.getAll('ids'))
    return new Promise<Response>((resolve) => replies.push(resolve))
  })
})

afterEach(() => {
  useQueueMetaStore.getState().clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function reply(index: number, tracks: Track[]) {
  replies[index](new Response(JSON.stringify(tracks), { headers: { 'Content-Type': 'application/json' } }))
  await vi.advanceTimersByTimeAsync(0)
}

describe('aislamiento de metadatos de la cola al cambiar de cuenta', () => {
  it('una respuesta en vuelo anterior al vaciado no repuebla la caché', async () => {
    ensureMeta(['t1'])
    await vi.advanceTimersByTimeAsync(30)
    useQueueMetaStore.getState().clear()
    await reply(0, [makeTrack(1, { title: 'Cuenta anterior' })])
    expect(useQueueMetaStore.getState().meta).toEqual({})
  })

  it('vaciar cancela el lote pendiente y una petición nueva solo incluye los IDs nuevos', async () => {
    ensureMeta(['t1'])
    useQueueMetaStore.getState().clear()
    ensureMeta(['t2'])
    await vi.advanceTimersByTimeAsync(30)
    expect(requests).toEqual([['t2']])
    await reply(0, [makeTrack(2)])
    expect(Object.keys(useQueueMetaStore.getState().meta)).toEqual(['t2'])
  })

  it('permite pedir el mismo ID en la cuenta nueva mientras la respuesta anterior sigue en vuelo', async () => {
    ensureMeta(['t1'])
    await vi.advanceTimersByTimeAsync(30)
    useQueueMetaStore.getState().clear()
    ensureMeta(['t1'])
    await vi.advanceTimersByTimeAsync(30)
    expect(requests).toEqual([['t1'], ['t1']])
    await reply(1, [makeTrack(1, { title: 'Cuenta actual' })])
    await reply(0, [makeTrack(1, { title: 'Cuenta anterior' })])
    expect(useQueueMetaStore.getState().meta.t1.title).toBe('Cuenta actual')
  })

  it('terminar una petición antigua no permite duplicar la petición actual del mismo ID', async () => {
    ensureMeta(['t1'])
    await vi.advanceTimersByTimeAsync(30)
    useQueueMetaStore.getState().clear()
    ensureMeta(['t1'])
    await vi.advanceTimersByTimeAsync(30)
    expect(requests).toEqual([['t1'], ['t1']])
    await reply(0, [])
    ensureMeta(['t1'])
    await vi.advanceTimersByTimeAsync(30)
    expect(requests).toEqual([['t1'], ['t1']])
    await reply(1, [makeTrack(1, { title: 'Cuenta actual' })])
    expect(useQueueMetaStore.getState().meta.t1.title).toBe('Cuenta actual')
  })

  it('detiene los siguientes lotes de una solicitud antigua después del vaciado', async () => {
    ensureMeta(Array.from({ length: 201 }, (_, i) => `t${i + 1}`))
    await vi.advanceTimersByTimeAsync(30)
    expect(requests[0]).toHaveLength(200)
    useQueueMetaStore.getState().clear()
    await reply(0, [])
    expect(requests).toHaveLength(1)
    expect(useQueueMetaStore.getState().meta).toEqual({})
  })
})
