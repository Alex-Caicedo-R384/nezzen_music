import { describe, expect, it } from 'vitest'
import { activeLyricTime, lyricSeekTime } from './timing'

const lines = [
  { time_ms: 1000, text: 'Uno' },
  { time_ms: 2500, text: 'Dos' },
  { time_ms: 2500, text: 'Dos voces' },
  { time_ms: 5000, text: 'Tres' },
]

describe('sincronización de letras con tiempo del audio', () => {
  it('no destaca antes de la primera línea y conserva el grupo de marcas repetidas', () => {
    expect(activeLyricTime(lines, 0.99, 0)).toBeNull()
    expect(activeLyricTime(lines, 2.5, 0)).toBe(2500)
    expect(activeLyricTime(lines, 4.99, 0)).toBe(2500)
    expect(activeLyricTime(lines, 5, 0)).toBe(5000)
  })
  it('aplica el desfase local después de las marcas normalizadas del LRC', () => {
    expect(activeLyricTime(lines, 2.5, 500)).toBe(1000)
    expect(activeLyricTime(lines, 3, 500)).toBe(2500)
    expect(activeLyricTime(lines, 2, -500)).toBe(2500)
  })
  it('seek y pausa se evalúan directamente, sin reloj acumulado ni factor de velocidad', () => {
    expect(activeLyricTime(lines, 5.1, 0)).toBe(5000)
    expect(activeLyricTime(lines, 1.5, 0)).toBe(1000)
    expect(activeLyricTime(lines, 1.5, 0)).toBe(1000)
    expect(activeLyricTime([], 5, 0)).toBeNull()
  })
  it('el clic añade el desfase y limita el seek al inicio y duración conocida', () => {
    expect(lyricSeekTime(2500, 500)).toBe(3)
    expect(lyricSeekTime(1000, -2000)).toBe(0)
    expect(lyricSeekTime(5000, 3000, 6)).toBe(6)
  })
})
