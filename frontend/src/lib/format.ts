const dateFmt = new Intl.DateTimeFormat('es', { day: '2-digit', month: 'short', year: 'numeric' })
const dateTimeFmt = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null) return '—'
  const total = Math.round(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

export function formatLongDuration(ms: number): string {
  const h = Math.floor(ms / 3_600_000)
  const m = Math.round((ms % 3_600_000) / 60_000)
  return h ? `${h} h ${m} min` : `${m} min`
}

export function formatSize(bytes: number | null | undefined): string {
  if (bytes == null) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = bytes
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`
}

export const formatDate = (iso: string | null | undefined) => (iso ? dateFmt.format(new Date(iso)) : '—')
export const formatDateTime = (iso: string | null | undefined) => (iso ? dateTimeFmt.format(new Date(iso)) : '—')

export function formatCount(n: number, one: string, many: string): string {
  return `${n.toLocaleString('es')} ${n === 1 ? one : many}`
}

export const AVAILABILITY_LABEL: Record<string, string> = {
  available: 'Disponible',
  unavailable: 'No disponible',
  missing: 'Posiblemente eliminada',
  trashed: 'En la papelera',
  deleted: 'Eliminada',
}

export const METADATA_LABEL: Record<string, string> = {
  pending: 'Metadatos pendientes',
  enriched: 'Metadatos leídos',
  error: 'Error de metadatos',
  needs_authorization: 'Requiere autorización',
  provisional: 'Provisional',
}

export const LYRICS_LABEL: Record<string, string> = {
  enhanced: 'Mejorada (por palabra)',
  synced: 'Sincronizada',
  plain: 'Sin sincronizar',
  none: 'Sin letra',
}

export const SCAN_STATUS_LABEL: Record<string, string> = {
  running: 'En curso',
  completed: 'Completado',
  partial: 'Parcial',
  cancelled: 'Cancelado',
  failed: 'Falló',
  interrupted: 'Interrumpido',
}
