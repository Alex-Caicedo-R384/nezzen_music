import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettingsStore } from '../../features/settings/useSettingsStore'
import { WaveSeekBar } from './WaveSeekBar'
import { GEOMETRY, envelope, layerHeight, ribbonPath } from './waveGeometry'
import { __waveClock, PERIOD_MS, subscribeWave, wavePhase } from './waveClock'

const rect = (el: Element, width = 300) => { el.getBoundingClientRect = () => ({ left: 0, width, top: 0, height: 28, right: width, bottom: 28, x: 0, y: 0, toJSON() {} }) }

beforeEach(() => useSettingsStore.getState().reset())
afterEach(() => vi.restoreAllMocks())

describe('geometría One UI 9 (cinta sobre la línea base)', () => {
  const g = GEOMETRY.compact
  const tops = (d: string) => [...d.matchAll(/C[\d.]+ [\d.]+ [\d.]+ [\d.]+ [\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]))
  it('la cinta queda por encima de la línea base y dentro de su altura máxima', () => {
    for (const i of [0, 1, 2]) {
      const d = ribbonPath(i, 260, 20, g, 1, 0.7, 1)
      const y = tops(d)
      expect(y.length).toBeGreaterThan(10)
      expect(Math.max(...y)).toBeLessThanOrEqual(20) // nunca por debajo de la línea
      expect(Math.min(...y)).toBeGreaterThanOrEqual(20 - g.ribbon - 0.01) // altura acotada
      expect(d.endsWith('Z')).toBe(true)
    }
  })
  it('se apaga antes del indicador y nace plana al inicio', () => {
    expect(envelope(0, 260, g)).toBe(0)
    expect(envelope(260 - g.thumb, 260, g)).toBe(0)
    expect(envelope(130, 260, g)).toBeGreaterThan(0.9)
  })
  it('geometría estable: al avanzar el progreso, el mismo x conserva su altura', () => {
    for (const x of [80, 120, 160]) expect(layerHeight(0, x, 300, g, 1, 0.4, 1)).toBeCloseTo(layerHeight(0, x, 420, g, 1, 0.4, 1), 5)
  })
  it('avanzar el progreso no remuestrea: los puntos ya dibujados no se mueven ni se estiran', () => {
    const pts = (end: number) => [...ribbonPath(0, end, 20, g, 1, 0.9, 1).matchAll(/C[\d.]+ [\d.]+ [\d.]+ [\d.]+ ([\d.]+) ([\d.]+)/g)].map((m) => `${m[1]},${m[2]}`)
    const a = pts(300), b = pts(306)
    // Lejos del indicador (antes del tramo de bajada), idénticos punto a punto.
    const safe = a.filter((p) => Number(p.split(',')[0]) < 300 - g.thumb * 1.15 - g.hump * 0.2 - 6)
    expect(safe.length).toBeGreaterThan(15)
    for (const p of safe) expect(b).toContain(p)
    // El inicio no depende del progreso.
    expect(layerHeight(0, 30, 120, g, 1, 0, 1)).toBeCloseTo(layerHeight(0, 30, 600, g, 1, 0, 1), 6)
  })
  it('progreso 0 % y muy corto: sin curva gigante comprimida', () => {
    expect(ribbonPath(0, 0, 20, g, 1, 0, 1)).toBe('')
    expect(ribbonPath(0, 8, 20, g, 1, 0, 1)).toBe('')
    const short = Math.max(...Array.from({ length: 20 }, (_, x) => layerHeight(0, x, 20, g, 1, 0, 1)))
    expect(short).toBeLessThan(g.ribbon * 0.35)
  })
  it('anchos 200/320/600/1000 px: forma válida y acotada a cualquier escala', () => {
    for (const w of [200, 320, 600, 1000]) {
      const hump = Math.min(440, Math.max(g.hump * 0.75, w * 0.4))
      const gw = { ...g, hump }
      const y = tops(ribbonPath(0, w, 20, gw, 1, 1.3, 1))
      expect(Math.min(...y)).toBeGreaterThanOrEqual(20 - g.ribbon - 0.01)
      expect(w / hump).toBeLessThan(3.2) // ~2,5 lomas por barra, como la referencia
    }
  })
  it('las capas no son copias desplazadas de una sinusoide (forma «seda»)', () => {
    const a = Array.from({ length: 60 }, (_, k) => layerHeight(0, 40 + k * 3, 300, g, 1, 0, 1))
    const b = Array.from({ length: 60 }, (_, k) => layerHeight(1, 40 + k * 3, 300, g, 1, 0, 1))
    const corr = a.reduce((s, v, i) => s + v * b[i], 0) / Math.sqrt(a.reduce((s, v) => s + v * v, 0) * b.reduce((s, v) => s + v * v, 0))
    expect(corr).toBeLessThan(0.995)
  })
  it('clásica y reposo: sin cinta en clásica; en pausa más baja pero visible', () => {
    expect(ribbonPath(0, 200, 20, g, 0, 0, 1)).toBe('')
    expect(layerHeight(0, 100, 200, g, 1, 0, 0.7)).toBeCloseTo(layerHeight(0, 100, 200, g, 1, 0, 1) * 0.7, 5)
  })
})

describe('WaveSeekBar', () => {
  const setup = (props: Partial<Parameters<typeof WaveSeekBar>[0]> = {}) => {
    const onSeek = vi.fn()
    const utils = render(<WaveSeekBar value={60} max={240} playing={false} onSeek={onSeek} trackKey="a" {...props} />)
    const slider = screen.getByRole('slider', { name: 'Posición de la canción' })
    rect(slider)
    return { ...utils, onSeek, slider }
  }

  it('semántica de slider y posición exacta del indicador', () => {
    const { slider, container } = setup()
    expect(slider).toHaveAttribute('aria-valuenow', '60')
    expect(slider).toHaveAttribute('aria-valuemax', '240')
    expect(slider).toHaveAttribute('aria-valuetext', '1:00 de 4:00')
    expect(slider).toHaveAttribute('data-state', 'paused')
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('clic: un único seek a la posición exacta', () => {
    const { slider, onSeek } = setup()
    fireEvent.pointerDown(slider, { clientX: 150, button: 0, pointerType: 'mouse' })
    fireEvent.pointerUp(slider, { clientX: 150, pointerType: 'mouse' })
    expect(onSeek).toHaveBeenCalledTimes(1)
    expect(onSeek).toHaveBeenCalledWith(120)
  })

  it('arrastre (ratón y táctil): vista previa inmediata y un solo seek al soltar', () => {
    for (const pointerType of ['mouse', 'touch']) {
      const { slider, onSeek, unmount } = setup()
      fireEvent.pointerDown(slider, { clientX: 30, button: 0, pointerType })
      fireEvent.pointerMove(slider, { clientX: 90, pointerType })
      fireEvent.pointerMove(slider, { clientX: 225, pointerType })
      expect(slider).toHaveAttribute('data-state', 'seeking')
      expect(slider).toHaveAttribute('aria-valuenow', '180') // feedback inmediato
      expect(onSeek).not.toHaveBeenCalled()
      fireEvent.pointerUp(slider, { clientX: 225, pointerType })
      expect(onSeek).toHaveBeenCalledTimes(1)
      expect(onSeek).toHaveBeenCalledWith(180)
      unmount()
    }
  })

  it('cambio de canción durante el arrastre: se cancela sin seek', () => {
    const { slider, onSeek, rerender } = setup()
    fireEvent.pointerDown(slider, { clientX: 200, button: 0 })
    rerender(<WaveSeekBar value={0} max={180} playing onSeek={onSeek} trackKey="b" />)
    fireEvent.pointerUp(slider, { clientX: 200 })
    expect(onSeek).not.toHaveBeenCalled()
    expect(slider).not.toHaveAttribute('data-state', 'seeking')
  })

  it('teclado: flechas, Mayús, Inicio y Fin, sin salirse de los límites', async () => {
    const { slider, onSeek } = setup()
    slider.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(onSeek).toHaveBeenLastCalledWith(65)
    await userEvent.keyboard('{ArrowLeft}')
    expect(onSeek).toHaveBeenLastCalledWith(55)
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
    expect(onSeek).toHaveBeenLastCalledWith(75)
    await userEvent.keyboard('{Home}')
    expect(onSeek).toHaveBeenLastCalledWith(0)
    await userEvent.keyboard('{End}')
    expect(onSeek).toHaveBeenLastCalledWith(240)
  })

  it('sin canción, duración desconocida o cero: desactivada y accesible', () => {
    for (const max of [0, NaN]) {
      const { slider, onSeek, unmount } = setup({ max, disabled: false })
      expect(slider).toHaveAttribute('aria-disabled', 'true')
      expect(slider).toHaveAttribute('tabindex', '-1')
      expect(slider).toHaveAttribute('aria-valuetext', 'Sin canción')
      fireEvent.pointerDown(slider, { clientX: 100, button: 0 })
      fireEvent.pointerUp(slider, { clientX: 100 })
      expect(onSeek).not.toHaveBeenCalled()
      unmount()
    }
  })

  it('canciones muy largas: tiempo con horas', () => {
    const { slider } = setup({ value: 3725, max: 5 * 3600 })
    expect(slider).toHaveAttribute('aria-valuetext', '1:02:05 de 5:00:00')
  })

  it('anima solo mientras suena; pausa congela (sin bucle)', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame')
    const { rerender, onSeek } = setup({ playing: false })
    expect(raf).not.toHaveBeenCalled()
    rerender(<WaveSeekBar value={60} max={240} playing onSeek={onSeek} trackKey="a" />)
    expect(raf).toHaveBeenCalled()
    const cancel = vi.spyOn(window, 'cancelAnimationFrame')
    rerender(<WaveSeekBar value={60} max={240} playing={false} onSeek={onSeek} trackKey="a" />)
    expect(cancel).toHaveBeenCalled()
  })

  it('buffering: estado discreto y distinto del progreso reproducido', () => {
    const { slider } = setup({ playing: false, buffering: true, buffer: 120 })
    expect(slider).toHaveAttribute('data-state', 'buffering')
    expect(slider).toHaveAttribute('aria-busy', 'true')
    expect(slider).toHaveAttribute('aria-valuenow', '60')
  })

  it('estilo clásico desde preferencias: sin cinta (solo línea e indicador)', () => {
    act(() => useSettingsStore.getState().setProgressStyle('classic'))
    const { slider, container } = setup({ playing: true })
    expect(slider).toHaveAttribute('data-style', 'classic')
    for (const p of container.querySelectorAll('path.nz-seek-layer')) expect(p.getAttribute('d') ?? '').toBe('')
    expect(container.querySelector('circle.nz-seek-thumb')).not.toBeNull()
  })
})

describe('reloj compartido de la onda', () => {
  beforeEach(() => __waveClock.reset())
  afterEach(() => { __waveClock.reset(); vi.useRealTimers() })
  it('un solo bucle para varias barras; se detiene cuando ninguna suena', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame')
    const a = subscribeWave({ draw() {}, visible: () => true })
    const b = subscribeWave({ draw() {}, visible: () => true })
    expect(raf).toHaveBeenCalledTimes(1) // la segunda barra no crea otro bucle
    expect(__waveClock.subscribers()).toBe(2)
    a(); expect(__waveClock.running()).toBe(true)
    b(); expect(__waveClock.running()).toBe(false)
  })
  it('la fase avanza con el tiempo real, se congela en pausa y continúa al reanudar; delta acotado', () => {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const seen: number[] = []
    const off = subscribeWave({ draw: (p) => seen.push(p), visible: () => true })
    const step = (ms: number) => { now += ms; frames.shift()!(now) }
    step(34); step(34); step(34)
    expect(seen).toHaveLength(3)
    expect(seen[1] - seen[0]).toBeCloseTo(seen[2] - seen[1], 9) // ritmo uniforme por tiempo
    const paused = wavePhase()
    off(); frames.length = 0 // pausa: nadie suscrito
    now += 5000
    expect(wavePhase()).toBe(paused) // congelada
    const seen2: number[] = []
    subscribeWave({ draw: (p) => seen2.push(p), visible: () => true })
    step(10_000) // pestaña oculta mucho tiempo: delta acotado (≤ 50 ms)
    expect(seen2[0] - paused).toBeGreaterThan(0)
    expect(seen2[0] - paused).toBeLessThanOrEqual((50 / PERIOD_MS) * 2 * Math.PI + 1e-9)
  })
  it('barras no visibles (bajo Cine) no se redibujan', () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return 1 })
    const hidden = vi.fn(), shown = vi.fn()
    subscribeWave({ draw: hidden, visible: () => false })
    subscribeWave({ draw: shown, visible: () => true })
    now = 40; frames.shift()!(now)
    expect(hidden).not.toHaveBeenCalled()
    expect(shown).toHaveBeenCalledTimes(1)
  })
})
