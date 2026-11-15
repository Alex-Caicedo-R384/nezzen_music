import { describe, expect, it } from 'vitest'
import { detectLowEnd, resolveEffects, TILT_MAX_DEG, type EffectsInput } from './effects'

const base: EffectsInput = { quality: 'auto', intensity: 'subtle', reducedMotion: false, lowEnd: false, finePointer: true }

describe('calidad × intensidad', () => {
  it('Alta reacciona a 30 Hz, Automática a 15 Hz y Baja no reacciona', () => {
    expect(resolveEffects({ ...base, quality: 'high' })).toMatchObject({ react: true, reactFps: 30, drift: true, backdrop: true })
    expect(resolveEffects(base)).toMatchObject({ react: true, reactFps: 24, drift: true, backdrop: true })
    expect(resolveEffects({ ...base, quality: 'low' })).toMatchObject({ react: false, drift: false, tilt: false, backdrop: false })
  })
  it('Automática se adapta: equipo modesto o fotogramas lentos degradan a baja', () => {
    expect(resolveEffects({ ...base, lowEnd: true })).toMatchObject({ react: true, reactFps: 15, drift: false, backdrop: false })
    expect(resolveEffects({ ...base, degraded: true })).toMatchObject({ react: false, drift: false })
    // Alta es una elección explícita: no se degrada sola.
    expect(resolveEffects({ ...base, quality: 'high', lowEnd: true })).toMatchObject({ react: true })
  })
  it('la intensidad es independiente de la calidad', () => {
    expect(resolveEffects({ ...base, quality: 'high', intensity: 'off' })).toMatchObject({ level: 0, react: false, drift: false, tilt: false, transitions: false, backdrop: true })
    expect(resolveEffects({ ...base, intensity: 'subtle' }).level).toBe(1)
    expect(resolveEffects({ ...base, intensity: 'immersive' }).level).toBeGreaterThan(1)
    expect(resolveEffects({ ...base, quality: 'low', intensity: 'immersive' })).toMatchObject({ react: false, transitions: true })
  })
  it('movimiento reducido apaga todo lo que se mueve', () => {
    expect(resolveEffects({ ...base, quality: 'high', reducedMotion: true })).toMatchObject({ react: false, drift: false, tilt: false, transitions: false })
  })
  it('la inclinación exige puntero preciso y queda limitada a 3°', () => {
    expect(resolveEffects({ ...base, finePointer: false }).tilt).toBe(false)
    expect(resolveEffects(base).tilt).toBe(true)
    expect(TILT_MAX_DEG).toBe(3)
  })
  it('detecta equipos modestos', () => {
    expect(detectLowEnd({ hardwareConcurrency: 4 } as Navigator)).toBe(true)
    expect(detectLowEnd({ hardwareConcurrency: 8, deviceMemory: 2 } as unknown as Navigator)).toBe(true)
    expect(detectLowEnd({ hardwareConcurrency: 8, connection: { saveData: true } } as unknown as Navigator)).toBe(true)
    expect(detectLowEnd({ hardwareConcurrency: 12, deviceMemory: 16 } as unknown as Navigator)).toBe(false)
  })
})
