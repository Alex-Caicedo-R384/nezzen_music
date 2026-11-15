import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { autoAction, fetchAutoStatus, fetchTracksByIds, prioritizeTracks, saveAutoSettings } from '../../lib/api'
import type { AutoStatus, Track, TrackPage } from '../../types/api'
import { useQueueMetaStore } from '../player/queueMeta'
import { invalidateChangedLyrics } from '../lyrics/cache'

export const AUTO_KEY = ['enrichment-auto'] as const

/** Estado de la cola automática. Sondeo adaptativo: 1,5 s mientras hay trabajo y 15 s en
 *  reposo (una consulta SQLite barata). Se descartó SSE/WebSocket: el proxy de Vite y el
 *  backend síncrono lo complican y el cursor ya evita transferir filas repetidas. */
export function useAutoStatus() {
  const qc = useQueryClient()
  return useQuery({
    queryKey: AUTO_KEY,
    queryFn: ({ signal }) => fetchAutoStatus(qc.getQueryData<AutoStatus>(AUTO_KEY)?.cursor ?? 0, signal),
    refetchInterval: (q) => (q.state.data?.state === 'running' || q.state.data?.state === 'backoff' ? 1500 : 15000),
    refetchIntervalInBackground: false,
  })
}

/** Sustituye en la caché solo las filas que cambiaron: no se recargan páginas de 200 filas. */
export async function patchTracks(qc: QueryClient, ids: string[]): Promise<boolean> {
  if (!ids.length) return false
  const rows: Track[] = []
  for (let i = 0; i < ids.length; i += 200) rows.push(...(await fetchTracksByIds(ids.slice(i, i + 200))))
  const byId = new Map(rows.map((r) => [r.id, r]))
  // Canciones ya en la cola: su título, artista y portada se actualizan solos.
  const meta = useQueueMetaStore.getState()
  meta.prime(rows.filter((r) => meta.meta[r.id]))
  qc.setQueriesData<TrackPage>({ queryKey: ['tracks'] }, (old) =>
    old && old.items.some((t) => byId.has(t.id)) ? { ...old, items: old.items.map((t) => byId.get(t.id) ?? t) } : old,
  )
  for (const id of ids) void qc.invalidateQueries({ queryKey: ['track', id], refetchType: 'active' })
  // ¿Alguna no estaba en ninguna página cargada? Puede ser una canción nueva que el backend
  // ocultaba hasta tener metadatos: quien llama decide si recargar la lista.
  const cached = new Set(qc.getQueriesData<TrackPage>({ queryKey: ['tracks'] }).flatMap(([, page]) => page?.items?.map((t) => t.id) ?? []))
  return rows.some((r) => !cached.has(r.id))
}

/** Montar una sola vez (Shell): aplica las actualizaciones que trae cada consulta. */
export function useAutoEnrichmentSync() {
  const qc = useQueryClient()
  const { data } = useAutoStatus()
  const lastAggregate = useRef(0)
  const wasBusy = useRef(false)
  const lastList = useRef(0)
  const pendingList = useRef(false)
  useEffect(() => {
    if (!data) return
    if (data.reset) {
      void qc.invalidateQueries({ queryKey: ['tracks'] })
    } else if (data.updated_ids.length) {
      invalidateChangedLyrics(qc, data.updated_ids)
      void patchTracks(qc, data.updated_ids).then((unseen) => {
        // Canciones recién leídas que aún no estaban listadas: entran ya con sus metadatos.
        if (!unseen || Date.now() - lastList.current < 4000) { pendingList.current ||= unseen; return }
        lastList.current = Date.now()
        void qc.invalidateQueries({ queryKey: ['tracks'] })
      }).catch(() => qc.invalidateQueries({ queryKey: ['tracks'] }))
    }
    // Totales y opciones de filtro: como mucho cada 10 s y al quedar en reposo.
    const busy = data.state === 'running'
    const now = Date.now()
    if (wasBusy.current && !busy && pendingList.current) {
      pendingList.current = false
      lastList.current = now
      void qc.invalidateQueries({ queryKey: ['tracks'] })
    }
    if ((data.updated_ids.length && now - lastAggregate.current > 10_000) || (wasBusy.current && !busy)) {
      lastAggregate.current = now
      void qc.invalidateQueries({ queryKey: ['stats'] })
      void qc.invalidateQueries({ queryKey: ['filter-options'] })
    }
    wasBusy.current = busy
  }, [data, qc])
}

export function useAutoActions() {
  const qc = useQueryClient()
  const apply = (s: AutoStatus) => qc.setQueryData<AutoStatus>(AUTO_KEY, (old) => ({ ...s, cursor: old?.cursor ?? s.cursor, updated_ids: [] }))
  const action = useMutation({ mutationFn: autoAction, onSuccess: apply })
  const settings = useMutation({ mutationFn: saveAutoSettings, onSuccess: apply })
  return { action, settings }
}

/** Envía a la cola (prioridad alta) las canciones pendientes indicadas, con debounce y
 *  sin repetir el mismo conjunto. ``visible`` sustituye al conjunto visible anterior. */
export function usePrioritize(ids: string[], opts: { visible?: boolean; level?: 'high' | 'medium'; delay?: number; enabled?: boolean } = {}) {
  const { visible = false, level = 'high', delay = 350, enabled = true } = opts
  const qc = useQueryClient()
  const sent = useRef('')
  const key = ids.join(',')
  useEffect(() => {
    const status = qc.getQueryData<AutoStatus>(AUTO_KEY)
    if (!enabled || !key || key === sent.current || status?.enabled === false) return
    const t = setTimeout(() => {
      sent.current = key
      prioritizeTracks({ track_ids: key.split(','), level, visible })
        .then((r) => {
          if (r.queued) void qc.invalidateQueries({ queryKey: AUTO_KEY })
        })
        .catch(() => {
          sent.current = ''
        })
    }, delay)
    return () => clearTimeout(t)
  }, [key, visible, level, delay, enabled, qc])
}

/** Pendientes de leer o con caché obsoleta (lo decide el backend; aquí basta el estado). */
export const needsMetadata = (t: Pick<Track, 'enrichment_state' | 'availability'>) =>
  t.availability === 'available' && t.enrichment_state === 'pending'
