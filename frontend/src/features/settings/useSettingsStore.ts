import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type Theme = 'dark' | 'light' | 'contrast'
export type Density = 'compact' | 'normal' | 'comfortable'
export type BlurLevel = 'off' | 'low' | 'medium' | 'high'
export type Transparency = 'low' | 'medium' | 'high'
export type AmbientLevel = 'off' | 'soft' | 'medium' | 'strong'

export const THEMES: { id: Theme; label: string }[] = [
  { id: 'dark', label: 'Vidrio oscuro' },
  { id: 'light', label: 'Vidrio claro' },
  { id: 'contrast', label: 'Alto contraste' },
]

export const ACCENTS = [
  { id: 'violet', label: 'Violeta', hue: 285 },
  { id: 'azure', label: 'Azul', hue: 245 },
  { id: 'teal', label: 'Turquesa', hue: 195 },
  { id: 'emerald', label: 'Esmeralda', hue: 160 },
  { id: 'amber', label: 'Ámbar', hue: 70 },
  { id: 'rose', label: 'Rosa', hue: 355 },
] as const

export type AccentId = (typeof ACCENTS)[number]['id']

export const BLUR_PX: Record<BlurLevel, number> = { off: 0, low: 10, medium: 18, high: 28 }
export const GLASS_ALPHA: Record<Transparency, number> = { low: 0.82, medium: 0.62, high: 0.44 }
export const ROW_HEIGHT: Record<Density, number> = { compact: 42, normal: 52, comfortable: 62 }

export const SIDEBAR_MIN = 180
export const SIDEBAR_MAX = 360
export const SIDEBAR_DEFAULT = 236
/** Panel derecho (Track Inspector): redimensionable; antes era fijo de 300 px. */
export const RIGHT_PANEL_MIN = 320
export const RIGHT_PANEL_MAX = 520
export const RIGHT_PANEL_DEFAULT = 380

export type ProgressStyle = 'wave' | 'classic'
export type WaveIntensity = 'soft' | 'medium' | 'intense'

export interface Appearance {
  theme: Theme
  accent: AccentId
  blur: BlurLevel
  transparency: Transparency
  density: Density
  ambient: AmbientLevel
  sidebarWidth: number
  rightPanelWidth: number
  sidebarOpen: boolean
  rightPanelOpen: boolean
  /** Barra de progreso del reproductor: ondulada (predeterminada) o clásica. */
  progressStyle: ProgressStyle
  waveIntensity: WaveIntensity
}

interface SettingsState extends Appearance {
  setTheme: (theme: Theme) => void
  setAccent: (accent: AccentId) => void
  setBlur: (b: BlurLevel) => void
  setTransparency: (t: Transparency) => void
  setDensity: (d: Density) => void
  setAmbient: (level: AmbientLevel) => void
  setProgressStyle: (s: ProgressStyle) => void
  setWaveIntensity: (i: WaveIntensity) => void
  setSidebarWidth: (width: number) => void
  setRightPanelWidth: (width: number) => void
  toggleSidebar: () => void
  toggleRightPanel: () => void
  hydrate: (a: Partial<Appearance> | null) => void
  reset: () => void
}

export const APPEARANCE_DEFAULTS: Appearance = {
  theme: 'dark',
  accent: 'violet',
  blur: 'medium',
  transparency: 'medium',
  density: 'normal',
  ambient: 'soft',
  sidebarWidth: SIDEBAR_DEFAULT,
  rightPanelWidth: RIGHT_PANEL_DEFAULT,
  sidebarOpen: true,
  rightPanelOpen: true,
  progressStyle: 'wave',
  waveIntensity: 'medium',
}

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback)

/** Valida preferencias que vienen de SQLite o de localStorage (pueden ser de otra versión). */
export function sanitizeAppearance(a: Partial<Appearance> | null | undefined): Partial<Appearance> {
  if (!a || typeof a !== 'object') return {}
  const d = APPEARANCE_DEFAULTS
  return {
    theme: pick<Theme>(a.theme, ['dark', 'light', 'contrast'], d.theme),
    accent: pick(a.accent, ACCENTS.map((x) => x.id), d.accent),
    blur: pick<BlurLevel>(a.blur, ['off', 'low', 'medium', 'high'], d.blur),
    transparency: pick<Transparency>(a.transparency, ['low', 'medium', 'high'], d.transparency),
    density: pick<Density>(a.density, ['compact', 'normal', 'comfortable'], d.density),
    // Versiones anteriores guardaban un booleano: true → suave, false → desactivado.
    ambient: typeof a.ambient === 'boolean' ? (a.ambient ? 'soft' : 'off') : pick<AmbientLevel>(a.ambient, ['off', 'soft', 'medium', 'strong'], d.ambient),
    sidebarWidth: typeof a.sidebarWidth === 'number' ? Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, a.sidebarWidth)) : d.sidebarWidth,
    rightPanelWidth: typeof a.rightPanelWidth === 'number' ? Math.min(RIGHT_PANEL_MAX, Math.max(RIGHT_PANEL_MIN, a.rightPanelWidth)) : d.rightPanelWidth,
    sidebarOpen: typeof a.sidebarOpen === 'boolean' ? a.sidebarOpen : d.sidebarOpen,
    rightPanelOpen: typeof a.rightPanelOpen === 'boolean' ? a.rightPanelOpen : d.rightPanelOpen,
    // Ausentes en preferencias anteriores: se adopta la ondulada sin tocar lo demás.
    progressStyle: pick<ProgressStyle>(a.progressStyle, ['wave', 'classic'], d.progressStyle),
    waveIntensity: pick<WaveIntensity>(a.waveIntensity, ['soft', 'medium', 'intense'], d.waveIntensity),
  }
}

export const appearanceOf = (s: Appearance): Appearance => ({
  theme: s.theme,
  accent: s.accent,
  blur: s.blur,
  transparency: s.transparency,
  density: s.density,
  ambient: s.ambient,
  sidebarWidth: s.sidebarWidth,
  rightPanelWidth: s.rightPanelWidth,
  sidebarOpen: s.sidebarOpen,
  rightPanelOpen: s.rightPanelOpen,
  progressStyle: s.progressStyle,
  waveIntensity: s.waveIntensity,
})

// Apariencia: localStorage para pintar al instante; la copia en SQLite (ui.appearance)
// la sincroniza useAppearanceSync al iniciar sesión.
export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      ...APPEARANCE_DEFAULTS,
      setTheme: (theme) => set({ theme }),
      setAccent: (accent) => set({ accent }),
      setBlur: (blur) => set({ blur }),
      setTransparency: (transparency) => set({ transparency }),
      setDensity: (density) => set({ density }),
      setAmbient: (ambient) => set({ ambient }),
      setProgressStyle: (progressStyle) => set({ progressStyle }),
      setWaveIntensity: (waveIntensity) => set({ waveIntensity }),
      setSidebarWidth: (w) => set({ sidebarWidth: Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(w))) }),
      setRightPanelWidth: (w) => set({ rightPanelWidth: Math.min(RIGHT_PANEL_MAX, Math.max(RIGHT_PANEL_MIN, Math.round(w))) }),
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      toggleRightPanel: () => set((s) => ({ rightPanelOpen: !s.rightPanelOpen })),
      hydrate: (a) => set(sanitizeAppearance(a)),
      reset: () => set(APPEARANCE_DEFAULTS),
    }),
    {
      name: 'nezzen.settings.v2',
      version: 2,
      merge: (persisted, current) => ({ ...current, ...sanitizeAppearance(persisted as Partial<Appearance>) }),
    },
  ),
)

/** Aplica la apariencia como atributos y variables CSS en <html>. */
export function applyAppearance(a: Appearance, root: HTMLElement = document.documentElement) {
  root.dataset.theme = a.theme
  root.dataset.density = a.density
  root.dataset.ambient = a.ambient
  const hue = ACCENTS.find((x) => x.id === a.accent)?.hue ?? 285
  root.style.setProperty('--accent-h', String(hue))
  root.style.setProperty('--blur', `${BLUR_PX[a.blur]}px`)
  root.style.setProperty('--glass-a', String(GLASS_ALPHA[a.transparency]))
}
