import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { usePlayerStore } from '../player/playerStore'
import { fetchLyrics, refreshLyrics, resetLyrics, saveLyrics, saveLyricsOffset } from '../../lib/api'
import type { LyricsInput, LyricsResponse } from '../../types/api'

export const lyricsKey = (accountId: string, trackId: string) => ['lyrics', accountId, trackId] as const

/** Opciones compartidas por el panel y la precarga: misma clave, una sola resolución. */
export const lyricsQuery = (accountId: string, trackId: string) => queryOptions({
  queryKey: lyricsKey(accountId, trackId),
  queryFn: async ({ signal }) => {
    const cached = await fetchLyrics(trackId, signal)
    signal.throwIfAborted()
    return cached.status === 'not_loaded' ? refreshLyrics(trackId, signal) : cached
  },
  staleTime: Infinity,
  retry: false,
  refetchOnWindowFocus: false,
})

/** Precarga la letra de la canción que suena (enseguida) y de la siguiente (a los 4 s),
 *  para que al abrir Letras o el modo cine ya esté resuelta. Montar una sola vez. */
export function useLyricsPrefetch(accountId: string) {
  const qc = useQueryClient()
  const currentId = usePlayerStore((s) => s.current()?.id ?? '')
  const nextId = usePlayerStore((s) => { const uid = s.upcoming()[0]; return (uid && s.queue.find((q) => q.uid === uid)?.id) || '' })
  const wantsPlay = usePlayerStore((s) => s.wantsPlay)
  useEffect(() => {
    if (!wantsPlay || !currentId) return
    const timers = [[currentId, 300], [nextId, 4000]].filter(([id]) => id)
      .map(([id, ms]) => setTimeout(() => void qc.prefetchQuery(lyricsQuery(accountId, id as string)), ms as number))
    return () => timers.forEach(clearTimeout)
  }, [qc, accountId, currentId, nextId, wantsPlay])
}

/** GET solo lee SQLite. La primera resolución forma parte de una única query
 *  compartida: abrir dos superficies no duplica lecturas de Drive. */
export function useLyrics(accountId: string, trackId: string) {
  const qc = useQueryClient()
  const key = lyricsKey(accountId, trackId)
  const query = useQuery(lyricsQuery(accountId, trackId))
  const apply = async (data: LyricsResponse) => {
    // Un evento de enriquecimiento pudo iniciar otro GET durante la mutación.
    await qc.cancelQueries({ queryKey: key, exact: true })
    qc.setQueryData(key, data)
  }
  const onMutate = async () => { await qc.cancelQueries({ queryKey: key, exact: true }) }
  // Las operaciones explícitas de una pista se ejecutan en orden, incluso si se
  // iniciaron en superficies distintas. Sus resultados solo actualizan esa cuenta/ID.
  const scope = { id: `lyrics:${accountId}:${trackId}` }
  const refresh = useMutation({ scope, onMutate, mutationFn: () => refreshLyrics(trackId), onSuccess: apply })
  const save = useMutation({ scope, onMutate, mutationFn: (body: LyricsInput) => saveLyrics(trackId, body), onSuccess: apply })
  const offset = useMutation({ scope, onMutate, mutationFn: (ms: number) => saveLyricsOffset(trackId, ms), onSuccess: apply })
  const reset = useMutation({ scope, onMutate, mutationFn: async () => {
    await resetLyrics(trackId)
    return refreshLyrics(trackId)
  }, onSuccess: apply })
  return { query, refresh, save, offset, reset }
}
