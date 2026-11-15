import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { cancelScan, fetchCurrentScan, startScan } from '../../lib/api'
import type { AuthSession } from '../../types/api'
import { invalidateLyricsAfterSync } from '../lyrics/cache'

const LIBRARY_KEYS = ['tracks', 'stats', 'filter-options', 'folders', 'health', 'drive-status']

/** Estado del trabajo de sincronización: sondeo rápido solo mientras corre. */
export function useSyncJob() {
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: ['scan', 'current'],
    queryFn: ({ signal }) => fetchCurrentScan(signal),
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 800 : 15000),
  })
  const status = query.data?.status
  const scanId = query.data?.id
  const accountId = qc.getQueryData<AuthSession>(['session'])?.account?.id
  const prev = useRef({ status, accountId })
  useEffect(() => {
    const before = prev.current
    if (before.status === 'running' && status && status !== 'running') {
      for (const k of LIBRARY_KEYS) void qc.invalidateQueries({ queryKey: [k] })
      if (accountId && scanId && before.accountId === accountId && (status === 'completed' || status === 'partial')) {
        // Un rename/movimiento puede cambiar el LRC asociado aun sin enriquecimiento.
        // Los distintos observadores comparten el refetch activo ya iniciado.
        void invalidateLyricsAfterSync(qc, accountId, scanId, status)
      }
    }
    prev.current = { status, accountId }
  }, [status, scanId, accountId, qc])
  return query
}

export function useSyncActions() {
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: ['scan', 'current'] })
  const start = useMutation({ mutationFn: startScan, onSettled: refresh })
  const cancel = useMutation({ mutationFn: cancelScan, onSettled: refresh })
  return { start, cancel }
}
