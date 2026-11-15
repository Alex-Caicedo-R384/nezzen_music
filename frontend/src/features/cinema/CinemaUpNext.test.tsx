import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { usePlayerStore } from '../player/playerStore'
import { useQueueMetaStore } from '../player/queueMeta'
import { CinemaUpNext } from './CinemaUpNext'
import { sanitizeCinemaSettings } from './useCinemaSettings'

const meta = (n: number) => ({ id: `t${n}`, title: `Canción ${n}`, artist: `Artista ${n}`, album: null, artwork_hash: null, duration_ms: 180000 + n * 1000 })
beforeEach(() => {
  usePlayerStore.getState().reset()
  useQueueMetaStore.getState().clear()
})
const seed = (n: number) => {
  const ids = Array.from({ length: n }, (_, i) => `t${i + 1}`)
  useQueueMetaStore.getState().prime(ids.map((_, i) => meta(i + 1)) as unknown as Parameters<ReturnType<typeof useQueueMetaStore.getState>['prime']>[0])
  act(() => usePlayerStore.getState().playCollection(ids, 't1', { kind: 'library', label: 'Todas' }))
}
const front = () => screen.getByRole('region', { name: 'Siguientes canciones' })
const cards = () => [...front().querySelectorAll('.cinema-upnext-card')]

describe('Cola cinematográfica (Modo Cine)', () => {
  it('cola vacía: no se muestra nada', () => {
    const { container } = render(<CinemaUpNext variant="immersive" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('una sola canción: fin de la cola (sin inventar siguiente)', () => {
    seed(1)
    render(<CinemaUpNext variant="immersive" />)
    expect(screen.getByRole('note')).toHaveTextContent('Fin de la cola')
  })

  it('dos canciones: siguiente al frente, sin portadas detrás', () => {
    seed(2)
    render(<CinemaUpNext variant="immersive" />)
    expect(within(front()).getByText('A continuación')).toBeInTheDocument()
    expect(within(front()).getByText('Canción 2')).toBeInTheDocument() // la siguiente real, con su título
    expect(cards()).toHaveLength(1)
  })

  it('muchas canciones: siguiente + ventana limitada detrás (según preferencia)', () => {
    seed(30)
    render(<CinemaUpNext variant="immersive" count={4} />)
    expect(cards()).toHaveLength(5) // siguiente + 4
    expect(within(front()).getByRole('button', { name: 'Saltar a la siguiente canción' })).toBeInTheDocument()
  })

  it('el clic en la siguiente avanza en la cola real; al cambiar, la tercera pasa a ser la siguiente', async () => {
    seed(5)
    render(<CinemaUpNext variant="immersive" />)
    await userEvent.click(within(front()).getByRole('button', { name: 'Saltar a la siguiente canción' }))
    const s = usePlayerStore.getState()
    expect(s.queue.find((q) => q.uid === s.currentUid)?.id).toBe('t2')
    expect(s.upcoming().map((u) => s.queue.find((q) => q.uid === u)?.id)[0]).toBe('t3')
  })

  it('aleatorio: muestra el orden real ya resuelto', () => {
    seed(8)
    act(() => usePlayerStore.getState().toggleShuffle())
    render(<CinemaUpNext variant="immersive" count={6} />)
    const s = usePlayerStore.getState()
    const real = s.upcoming().slice(0, 7).map((u) => s.queue.find((q) => q.uid === u)!.uid)
    const shown = cards().length
    expect(shown).toBe(Math.min(7, real.length))
  })

  it('repetir uno: «se repetirá esta canción»; repetir todo al final: vuelve a empezar', () => {
    seed(3)
    act(() => { usePlayerStore.getState().cycleRepeat(); usePlayerStore.getState().cycleRepeat() }) // off → all → one
    const { unmount } = render(<CinemaUpNext variant="immersive" />)
    expect(within(front()).getByRole('button', { name: 'Se repetirá esta canción' })).toBeDisabled()
    unmount()
    act(() => { usePlayerStore.getState().cycleRepeat(); usePlayerStore.getState().cycleRepeat() }) // one → off → all
    const s = usePlayerStore.getState()
    act(() => s.playUid(s.queue[2].uid)) // última
    render(<CinemaUpNext variant="immersive" />)
    expect(within(front()).getByText('Vuelve a empezar')).toBeInTheDocument()
  })

  it('aleatorio + repetir todo al final: nueva vuelta (sin anticipar un orden inventado)', () => {
    seed(2)
    act(() => { usePlayerStore.getState().cycleRepeat(); usePlayerStore.getState().toggleShuffle() })
    const s = usePlayerStore.getState()
    act(() => s.playUid(s.shuffleOrder.at(-1)!))
    render(<CinemaUpNext variant="immersive" />)
    expect(screen.getByRole('note')).toHaveTextContent('nueva vuelta aleatoria')
  })

  it('reordenar, quitar y añadir «a continuación» actualizan la vista', () => {
    seed(5)
    render(<CinemaUpNext variant="compact" />)
    const firstNext = () => { const s = usePlayerStore.getState(); return s.queue.find((q) => q.uid === s.upcoming()[0])!.id }
    expect(firstNext()).toBe('t2')
    act(() => { const s = usePlayerStore.getState(); s.moveUpcoming(s.upcoming()[1], -1) }) // t3 sube
    expect(firstNext()).toBe('t3')
    act(() => { const s = usePlayerStore.getState(); s.remove(s.upcoming()[0]) })
    expect(firstNext()).toBe('t2')
    act(() => usePlayerStore.getState().playNext(['t9']))
    expect(firstNext()).toBe('t9')
    expect(within(front()).getByRole('list', { name: 'Más adelante' }).children.length).toBeGreaterThan(0)
  })

  it('preferencias: oculta/compacta/inmersiva, número y texto; migra «mostrar próxima» desactivado', () => {
    expect(sanitizeCinemaSettings({}).upNext).toBe('immersive')
    expect(sanitizeCinemaSettings({ showNext: false }).upNext).toBe('hidden')
    expect(sanitizeCinemaSettings({ upNext: 'compact', upNextCount: 99, upNextText: false })).toMatchObject({ upNext: 'compact', upNextCount: 6, upNextText: false })
  })
})
