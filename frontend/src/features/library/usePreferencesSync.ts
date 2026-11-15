import { useEffect } from 'react'
import { fetchPreference, savePreference } from '../../lib/api'
import { type LibraryFilters, type TablePrefs, useLibraryStore } from './libraryStore'

const TABLE_KEY = 'library.table'
const FILTERS_KEY = 'library.filters'

/** Carga las preferencias desde SQLite al iniciar y guarda los cambios con debounce. */
export function usePreferencesSync(delay = 600) {
  useEffect(() => {
    let cancelled = false
    Promise.allSettled([fetchPreference<Partial<TablePrefs>>(TABLE_KEY), fetchPreference<Partial<LibraryFilters>>(FILTERS_KEY)]).then(
      ([t, f]) => {
        if (cancelled) return
        useLibraryStore.getState().hydrate(
          t.status === 'fulfilled' ? t.value.value : null,
          f.status === 'fulfilled' ? f.value.value : null,
        )
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let tTable: ReturnType<typeof setTimeout> | undefined
    let tFilters: ReturnType<typeof setTimeout> | undefined
    const unsub = useLibraryStore.subscribe((s, prev) => {
      if (!s.hydrated || !prev.hydrated) return // no sobrescribir antes de cargar
      if (s.table !== prev.table) {
        clearTimeout(tTable)
        tTable = setTimeout(() => void savePreference(TABLE_KEY, s.table).catch(() => {}), delay)
      }
      if (s.filters !== prev.filters) {
        clearTimeout(tFilters)
        tFilters = setTimeout(() => void savePreference(FILTERS_KEY, s.filters).catch(() => {}), delay)
      }
    })
    return () => {
      unsub()
      clearTimeout(tTable)
      clearTimeout(tFilters)
    }
  }, [delay])
}
