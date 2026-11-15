import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchPreference, savePreference } from '../../lib/api'
import type { EffectsIntensity, EffectsQuality } from './effects'

export interface CinemaSettings {
  font: 'sans' | 'serif' | 'mono'
  fontSize: number
  align: 'left' | 'center' | 'right'
  highlight: number
  lineSpacing: number
  autoScroll: boolean
  showArtwork: boolean
  showNext: boolean
  /** Vista de siguientes canciones en Cine. */
  upNext: 'hidden' | 'compact' | 'immersive'
  /** Portadas de la cola visibles detrás de la siguiente (2–6). */
  upNextCount: number
  /** Título y artista de la siguiente canción. */
  upNextText: boolean
  idleSeconds: number
  initialMode: 'cover' | 'lyrics'
  ambient: number
  blur: number
  coverSize: number
  visualizer: boolean
  visualizerStyle: 'bars' | 'wave'
  sensitivity: number
  showTech: boolean
  reducedMotion: boolean
  quality: EffectsQuality
  intensity: EffectsIntensity
}

export const CINEMA_DEFAULTS: CinemaSettings = {
  font: 'sans', fontSize: 44, align: 'left', highlight: 0.85, lineSpacing: 1.6,
  autoScroll: true, showArtwork: true, showNext: true, upNext: 'immersive', upNextCount: 4, upNextText: true, idleSeconds: 6,
  initialMode: 'cover', ambient: 0.7, blur: 0.5, coverSize: 1, visualizer: false,
  visualizerStyle: 'bars', sensitivity: 1, showTech: false, reducedMotion: false,
  quality: 'auto', intensity: 'subtle',
}

const bounded = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback

export function sanitizeCinemaSettings(raw: unknown): CinemaSettings {
  const r = raw && typeof raw === 'object' ? raw as Partial<CinemaSettings> : {}
  return {
    font: r.font === 'serif' || r.font === 'mono' ? r.font : 'sans',
    fontSize: Math.round(bounded(r.fontSize, 44, 24, 72)),
    align: r.align === 'center' || r.align === 'right' ? r.align : 'left',
    highlight: bounded(r.highlight, 0.85, 0.55, 1),
    lineSpacing: bounded(r.lineSpacing, 1.6, 1.2, 2.2),
    autoScroll: typeof r.autoScroll === 'boolean' ? r.autoScroll : true,
    showArtwork: typeof r.showArtwork === 'boolean' ? r.showArtwork : true,
    showNext: typeof r.showNext === 'boolean' ? r.showNext : true,
    // Preferencias anteriores sin `upNext`: «Mostrar próxima canción» desactivado → Oculta.
    upNext: r.upNext === 'hidden' || r.upNext === 'compact' || r.upNext === 'immersive' ? r.upNext : r.showNext === false ? 'hidden' : 'immersive',
    upNextCount: Math.round(bounded(r.upNextCount, 4, 2, 6)),
    upNextText: typeof r.upNextText === 'boolean' ? r.upNextText : true,
    idleSeconds: Math.round(bounded(r.idleSeconds, 6, 0, 30)),
    initialMode: r.initialMode === 'lyrics' ? 'lyrics' : 'cover',
    ambient: bounded(r.ambient, 0.7, 0, 1),
    blur: bounded(r.blur, 0.5, 0, 1),
    coverSize: bounded(r.coverSize, 1, 0.7, 1.15),
    visualizer: typeof r.visualizer === 'boolean' ? r.visualizer : false,
    visualizerStyle: r.visualizerStyle === 'wave' ? 'wave' : 'bars',
    sensitivity: bounded(r.sensitivity, 1, 0.5, 2),
    showTech: typeof r.showTech === 'boolean' ? r.showTech : false,
    reducedMotion: typeof r.reducedMotion === 'boolean' ? r.reducedMotion : false,
    quality: r.quality === 'high' || r.quality === 'low' ? r.quality : 'auto',
    intensity: r.intensity === 'off' || r.intensity === 'immersive' ? r.intensity : 'subtle',
  }
}

/** Una configuración compartida por cuenta; los PUT se ejecutan en orden. */
export function useCinemaSettings(accountId: string) {
  const qc = useQueryClient()
  const key = ['cinema-settings', accountId] as const
  const lifetime = useRef({ accountId, active: true })
  useEffect(() => {
    const owner = { accountId, active: true }
    lifetime.current = owner
    return () => { owner.active = false }
  }, [accountId])
  const options = {
    queryKey: key,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const preference = await fetchPreference('cinema.settings', signal)
      signal.throwIfAborted()
      return sanitizeCinemaSettings(preference.value)
    },
    staleTime: Infinity,
    retry: false,
  }
  const query = useQuery(options)
  const save = useMutation({
    scope: { id: `cinema-settings:${accountId}` },
    mutationFn: async ({ settings, owner }: { settings: CinemaSettings; owner: { accountId: string; active: boolean } }) => {
      // La cookie puede pertenecer a otra cuenta tras desmontar esta superficie.
      // No iniciar entonces los PUT que aún estaban esperando en la cola.
      if (owner.active) await savePreference('cinema.settings', settings)
    },
  })
  const update = async (patch: Partial<CinemaSettings>) => {
    const owner = lifetime.current
    if (owner.accountId !== accountId || !owner.active) return
    try {
      // Una edición temprana espera la primera lectura para conservar los campos
      // ya guardados. Cada parche se aplica después sobre la caché más reciente.
      const hydrated = await qc.ensureQueryData(options)
      if (!owner.active) return
      await qc.cancelQueries({ queryKey: key, exact: true }, { revert: false })
      if (!owner.active) return
      const next = sanitizeCinemaSettings({ ...(qc.getQueryData<CinemaSettings>(key) ?? hydrated), ...patch })
      qc.setQueryData(key, next)
      save.mutate({ settings: next, owner })
    } catch {
      // La consulta conserva su error. No sobrescribir preferencias desconocidas
      // con valores por defecto si no se pudo completar la hidratación.
    }
  }
  const saveError = save.variables?.owner.accountId === accountId ? save.error : null
  return { settings: query.data ?? CINEMA_DEFAULTS, update, ready: !query.isPending, error: saveError ?? query.error }
}
