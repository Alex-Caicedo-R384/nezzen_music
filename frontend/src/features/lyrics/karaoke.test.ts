import { describe, expect, it } from 'vitest'
import { wordProgress } from './timing'

const words = [{ start_ms: 1000, end_ms: 1500, text: 'Hola ' }, { start_ms: 1500, end_ms: 1500, text: 'mundo' }]

describe('wordProgress', () => {
  it('rellena la palabra actual y deja las siguientes en cero', () => {
    expect(wordProgress(words, 1250, 3000)).toEqual([0.5, 0])
  })
  it('sin cierre explícito, la última palabra dura hasta el fin de la línea', () => {
    expect(wordProgress(words, 2250, 3000)).toEqual([1, 0.5])
    expect(wordProgress(words, 3000, 3000)).toEqual([1, 1])
  })
  it('antes de la línea nada está cantado', () => {
    expect(wordProgress(words, 0, 3000)).toEqual([0, 0])
  })
})
