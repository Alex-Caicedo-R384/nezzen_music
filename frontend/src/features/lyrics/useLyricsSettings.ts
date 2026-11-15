import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchPreference, savePreference } from '../../lib/api'

export interface LyricsSettings {
  font: 'sans' | 'serif' | 'mono'
  size: number
  align: 'left' | 'center' | 'right'
  autoScroll: boolean
}

export const LYRICS_DEFAULTS: LyricsSettings = { font: 'sans', size: 20, align: 'center', autoScroll: true }

export function sanitizeLyricsSettings(raw: unknown): LyricsSettings {
  const r = raw && typeof raw === 'object' ? raw as Partial<LyricsSettings> : {}
  return {
    font: r.font === 'serif' || r.font === 'mono' ? r.font : 'sans',
    size: typeof r.size === 'number' && Number.isFinite(r.size) ? Math.min(40, Math.max(14, Math.round(r.size))) : 20,
    align: r.align === 'left' || r.align === 'right' ? r.align : 'center',
    autoScroll: typeof r.autoScroll === 'boolean' ? r.autoScroll : true,
  }
}

/** Una copia en memoria por cuenta, compartida por panel/drawer/expandido. */
export function useLyricsSettings(accountId: string) {
  const qc = useQueryClient()
  const key = ['lyrics-settings', accountId] as const
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => sanitizeLyricsSettings((await fetchPreference('lyrics.settings', signal)).value),
    staleTime: Infinity,
    retry: false,
  })
  const save = useMutation({
    scope: { id: `lyrics-settings:${accountId}` },
    mutationFn: (settings: LyricsSettings) => savePreference('lyrics.settings', settings),
  })
  const update = (patch: Partial<LyricsSettings>) => {
    const next = sanitizeLyricsSettings({ ...(qc.getQueryData<LyricsSettings>(key) ?? LYRICS_DEFAULTS), ...patch })
    qc.setQueryData(key, next)
    save.mutate(next)
  }
  return { settings: query.data ?? LYRICS_DEFAULTS, update, ready: !query.isPending, error: save.error ?? query.error }
}
