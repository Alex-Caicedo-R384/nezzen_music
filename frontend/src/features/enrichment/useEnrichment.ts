import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { cancelEnrichment, fetchEnrichment, startEnrichment } from '../../lib/api'
import { refreshMetaIfQueued } from '../player/queueMeta'
import { invalidateChangedLyrics } from '../lyrics/cache'

/** Progreso del enriquecimiento. Las filas se actualizan sin recargar: al aparecer
 *  canciones actualizadas se invalidan solo las consultas de canciones visibles. */
export function useEnrichmentJob() {
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: ['enrichment'],
    queryFn: ({ signal }) => fetchEnrichment(signal),
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 700 : false),
  })
  const job = query.data
  const seen = useRef<{ id?: string; n: number; status?: string }>({ n: 0 })
  useEffect(() => {
    if (!job) return
    const changed = job.id !== seen.current.id || job.updated_ids.length !== seen.current.n || job.status !== seen.current.status
    if (changed) {
      void qc.invalidateQueries({ queryKey: ['tracks'] })
      const fresh = job.updated_ids.slice(seen.current.id === job.id ? seen.current.n : 0)
      for (const id of fresh) void qc.invalidateQueries({ queryKey: ['track', id] })
      refreshMetaIfQueued(fresh)
      invalidateChangedLyrics(qc, fresh)
      if (job.status !== 'running') {
        void qc.invalidateQueries({ queryKey: ['track'] })
        void qc.invalidateQueries({ queryKey: ['filter-options'] })
        void qc.invalidateQueries({ queryKey: ['stats'] })
      }
    }
    seen.current = { id: job.id, n: job.updated_ids.length, status: job.status }
  }, [job, qc])
  return query
}

export function useEnrichmentActions() {
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: ['enrichment'] })
  const start = useMutation({ mutationFn: startEnrichment, onSettled: refresh })
  const cancel = useMutation({ mutationFn: cancelEnrichment, onSettled: refresh })
  return { start, cancel }
}
