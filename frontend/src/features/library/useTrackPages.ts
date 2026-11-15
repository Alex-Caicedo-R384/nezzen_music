import { keepPreviousData, useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { type TrackQuery, fetchTracks } from '../../lib/api'
import type { Track } from '../../types/api'

export const PAGE_SIZE = 200

export type TrackBase = Omit<TrackQuery, 'offset' | 'limit'>

/** Carga solo las páginas visibles (ordenación/paginación en SQLite). Permite saltar a
 *  cualquier punto de una biblioteca grande sin descargar todas las páginas previas. */
export function useTrackPages(base: TrackBase, firstIndex: number, lastIndex: number) {
  const pages = useMemo(() => {
    const a = Math.max(0, Math.floor(firstIndex / PAGE_SIZE))
    const b = Math.max(a, Math.floor(lastIndex / PAGE_SIZE))
    return Array.from({ length: b - a + 1 }, (_, i) => a + i)
  }, [firstIndex, lastIndex])
  const key = JSON.stringify(base)
  const results = useQueries({
    queries: [0, ...pages.filter((p) => p !== 0)].map((page) => ({
      queryKey: ['tracks', key, page],
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchTracks({ ...base, offset: page * PAGE_SIZE, limit: PAGE_SIZE }, signal),
      placeholderData: page === 0 ? keepPreviousData : undefined,
      staleTime: 30_000,
    })),
  })
  const first = results[0]
  const rows = useMemo(() => {
    const map = new Map<number, Track>()
    const all = [0, ...pages.filter((p) => p !== 0)]
    results.forEach((r, i) => {
      const page = all[i]
      r.data?.items.forEach((t, j) => map.set(page * PAGE_SIZE + j, t))
    })
    return map
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.map((r) => r.dataUpdatedAt).join(','), pages.join(',')])
  return {
    rows,
    total: first.data?.total ?? 0,
    isLoading: first.isPending,
    isFetching: results.some((r) => r.isFetching),
    isPlaceholder: first.isPlaceholderData,
    error: first.error,
  }
}
