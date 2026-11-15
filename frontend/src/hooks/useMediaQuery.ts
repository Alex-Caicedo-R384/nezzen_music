import { useEffect, useState } from 'react'

/** Coincidencia de una media query, reactiva a los cambios (sin escuchar resize). */
export function useMediaQuery(query: string): boolean {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  const [matches, setMatches] = useState(get)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const list = window.matchMedia(query)
    const on = () => setMatches(list.matches)
    on()
    list.addEventListener?.('change', on)
    return () => list.removeEventListener?.('change', on)
  }, [query])
  return matches
}
