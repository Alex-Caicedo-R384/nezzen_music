import { useEffect, useState } from 'react'
import { usePlayerStore } from './playerStore'

/** «Cargando» visible solo si la espera dura más de ~450 ms: el cambio normal de canción
 *  (inicio precargado) no enseña un spinner que parpadea. */
export function useLoadingVisible(delay = 800): boolean {
  const loading = usePlayerStore((s) => s.status === 'loading' && s.wantsPlay)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!loading) return
    const t = setTimeout(() => setShown(true), delay)
    return () => { clearTimeout(t); setShown(false) }
  }, [loading, delay])
  return loading && shown
}
