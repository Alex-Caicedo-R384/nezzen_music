import type { QueryClient } from '@tanstack/react-query'
import type { AuthSession } from '../../types/api'

const lastSyncEvent = new WeakMap<QueryClient, { key: string }>()

/** Una única renovación por final de sync. Cancelar primero evita reutilizar un
 *  GET iniciado antes del cambio; los demás observadores no cancelan el nuevo GET. */
export async function invalidateLyricsAfterSync(qc: QueryClient, accountId: string, scanId: string, status: 'completed' | 'partial') {
  const key = JSON.stringify([accountId, scanId, status])
  if (lastSyncEvent.get(qc)?.key === key) return
  const event = { key }
  lastSyncEvent.set(qc, event)
  const queryKey = ['lyrics', accountId]
  await qc.cancelQueries({ queryKey })
  if (lastSyncEvent.get(qc) !== event || qc.getQueryData<AuthSession>(['session'])?.account?.id !== accountId) return
  await qc.invalidateQueries({ queryKey, refetchType: 'active' }, { cancelRefetch: false })
}

/** El enriquecimiento puede descubrir letras incrustadas después de abrir el panel.
 *  Solo refresca la caché SQLite de las pistas cambiadas de la cuenta actual. */
export function invalidateChangedLyrics(qc: QueryClient, ids: string[]) {
  const accountId = qc.getQueryData<AuthSession>(['session'])?.account?.id
  if (!accountId || !ids.length) return
  const changed = new Set(ids)
  void qc.invalidateQueries({
    predicate: (q) => q.queryKey[0] === 'lyrics' && q.queryKey[1] === accountId && typeof q.queryKey[2] === 'string' && changed.has(q.queryKey[2]),
    refetchType: 'active',
  })
}
