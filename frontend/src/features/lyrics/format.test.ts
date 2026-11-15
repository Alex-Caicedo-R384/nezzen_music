import { describe, expect, it } from 'vitest'
import { detectLyricsTiming, lyricsTiming } from './format'

describe('tipo de sincronización, independiente del proveedor', () => {
  it('distingue texto, línea y palabra sin depender del minuto inicial', () => {
    expect(detectLyricsTiming('Hola mundo')).toBe('plain')
    expect(detectLyricsTiming('[01:20.25]Hola mundo')).toBe('line')
    expect(detectLyricsTiming('[01:20.25]<01:20.25>Hola <01:21.00>mundo')).toBe('word')
    expect(detectLyricsTiming('[00:00]\n[01:20]<01:20>Hola')).toBe('word')
  })
  it('identifica sincronización parcial y marcas sin texto', () => {
    expect(detectLyricsTiming('[00:01]<00:01>Hola\n[00:02]Mundo')).toBe('mixed')
    expect(detectLyricsTiming('[00:01]<00:01>')).toBe('line')
    expect(detectLyricsTiming('[00:01][nezzen:literal-v1]<00:01>literal')).toBe('line')
  })
  it('clasifica la reproducción por palabras parseadas, no por synced solamente', () => {
    const line = { time_ms: 1000, text: 'Hola' }
    const word = { ...line, words: [{ start_ms: 1000, end_ms: 2000, text: 'Hola' }] }
    expect(lyricsTiming(false, [word])).toBe('plain')
    expect(lyricsTiming(true, [line])).toBe('line')
    expect(lyricsTiming(true, [word])).toBe('word')
    expect(lyricsTiming(true, [word, line])).toBe('mixed')
  })
})
