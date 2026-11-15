import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { UNAUTHORIZED_EVENT, fetchSession } from '../../lib/api'

export function useSession() {
  const qc = useQueryClient()
  const query = useQuery({ queryKey: ['session'], queryFn: ({ signal }) => fetchSession(signal), staleTime: 60_000, retry: false })
  useEffect(() => {
    const onUnauthorized = () => void qc.invalidateQueries({ queryKey: ['session'] })
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
  }, [qc])
  return query
}
