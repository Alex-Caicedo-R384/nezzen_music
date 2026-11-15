import { describe, expect, it } from 'vitest'
import { rise } from './particleMotion'

describe('polvo ascendente', () => {
  it('sube despacio y mantiene la misma velocidad a 30 y 60 fps', () => {
    let a = 0.5, b = 0.5
    for (let i = 0; i < 30; i++) a = rise(a, 0.004, 1000 / 30)
    for (let i = 0; i < 60; i++) b = rise(b, 0.004, 1000 / 60)
    expect(a).toBeCloseTo(0.496)
    expect(a).toBeCloseTo(b)
  })
  it('reaparece abajo al salir por arriba y limita saltos tras inactividad', () => {
    expect(rise(-0.0199, 0.004, 60)).toBe(1.02)
    expect(rise(0.5, 0.004, 5000)).toBeCloseTo(0.49976)
  })
})
