import { useEffect } from 'react'
import { fetchPreference, savePreference } from '../../lib/api'
import { type Appearance, appearanceOf, applyAppearance, useSettingsStore } from './useSettingsStore'

const KEY = 'ui.appearance'

/** Aplica la apariencia a <html> en cada cambio (también sin sesión). */
export function useApplyAppearance() {
  useEffect(() => {
    applyAppearance(appearanceOf(useSettingsStore.getState()))
    return useSettingsStore.subscribe((s) => applyAppearance(appearanceOf(s)))
  }, [])
}

/** Con sesión: carga la copia guardada en SQLite y guarda los cambios con debounce. */
export function useAppearanceSync(delay = 700) {
  useEffect(() => {
    let ready = false
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    fetchPreference<Partial<Appearance>>(KEY)
      .then((p) => {
        if (!cancelled && p.value) useSettingsStore.getState().hydrate(p.value)
      })
      .catch(() => {})
      .finally(() => {
        ready = true
      })
    const unsub = useSettingsStore.subscribe((s, prev) => {
      if (!ready) return // no sobrescribir lo guardado antes de leerlo
      const a = appearanceOf(s)
      if (JSON.stringify(a) === JSON.stringify(appearanceOf(prev))) return
      clearTimeout(timer)
      timer = setTimeout(() => void savePreference(KEY, a).catch(() => {}), delay)
    })
    return () => {
      cancelled = true
      unsub()
      clearTimeout(timer)
    }
  }, [delay])
}
