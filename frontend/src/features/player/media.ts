import { useEffect } from 'react'
import { usePlayerStore } from './playerStore'

// Solo las acciones registradas correctamente tienen un dueño en MediaSession.
export const registeredMediaActions = new Set<MediaSessionAction>()
const mediaKeyActions: Record<string, MediaSessionAction[]> = {
  MediaTrackNext: ['nexttrack'], MediaTrackPrevious: ['previoustrack'],
  MediaPlayPause: ['play', 'pause'], MediaStop: ['stop'],
}

export const streamUrl = (id: string) => `/api/tracks/${encodeURIComponent(id)}/stream`

// Varios nombres por formato: cada navegador reconoce variantes distintas
// (p. ej. Safari/Chromium responden '' a uno y 'maybe' a otro).
const MIME: Record<string, string[]> = {
  mp3: ['audio/mpeg', 'audio/mp3'],
  flac: ['audio/flac', 'audio/x-flac', 'audio/ogg; codecs=flac'],
  wav: ['audio/wav', 'audio/wave', 'audio/x-wav', 'audio/wav; codecs=1'],
  m4a: ['audio/mp4', 'audio/x-m4a', 'audio/mp4; codecs="mp4a.40.2"', 'audio/aac'],
  aac: ['audio/aac', 'audio/aacp', 'audio/x-aac', 'audio/mp4; codecs="mp4a.40.2"'],
  ogg: ['audio/ogg', 'audio/ogg; codecs=vorbis', 'audio/ogg; codecs=opus'],
  opus: ['audio/ogg; codecs=opus', 'audio/opus', 'audio/webm; codecs=opus'],
}

/** Formato reproducible por ESTE navegador (no se transcodifica en el backend).
 *  Solo descarta si el navegador rechaza TODAS las variantes; los casos dudosos se
 *  intentan reproducir y, si fallan, el error de decodificación lo explica. */
export function canPlay(ext: string, audio?: HTMLAudioElement | null): boolean {
  const mimes = MIME[(ext ?? '').toLowerCase().replace(/^\./, '')]
  if (!mimes) return false
  const el = audio ?? (typeof document !== 'undefined' ? document.createElement('audio') : null)
  return !!el && mimes.some((m) => el.canPlayType(m) !== '')
}

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) && !(el instanceof HTMLInputElement && el.type === 'range')

/** Atajos: Espacio reproducir/pausar · ←/→ ±5 s · Mayús+←/→ anterior/siguiente ·
 *  ↑/↓ volumen · M silenciar · S aleatorio · R repetición. Teclas multimedia de teclado soportadas. */
export function useKeyboardShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key
      const isMediaKey = k.startsWith('Media') || k.startsWith('Audio')
      if (e.defaultPrevented) return
      // No consumir el evento: el navegador lo entrega al handler multimedia.
      const actions = mediaKeyActions[k]
      if (actions?.every(action => registeredMediaActions.has(action))) return
      if (!isMediaKey && (e.ctrlKey || e.metaKey || e.altKey || typing(e.target))) return
      // Los sliders conservan sus flechas nativas, también en Cine.
      if (e.target instanceof HTMLInputElement && e.target.type === 'range') return
      if (!isMediaKey && e.target instanceof HTMLElement && e.target.closest('[role="menu"],[role="dialog"]') && !e.target.closest('[data-cinema-root]')) return
      const s = usePlayerStore.getState()
      let handled = true
      if (k === 'MediaPlayPause') s.togglePlay()
      else if (k === 'MediaTrackNext') s.next()
      else if (k === 'MediaTrackPrevious') s.prev()
      else if (k === 'MediaStop') s.stop()
      else if (k === 'AudioVolumeUp') s.setVolume(s.volume + 0.05)
      else if (k === 'AudioVolumeDown') s.setVolume(s.volume - 0.05)
      else if (k === 'AudioVolumeMute') s.toggleMute()
      else if (k === ' ' && !(e.target instanceof HTMLButtonElement)) s.togglePlay()
      else if (k === 'ArrowRight' && e.shiftKey) s.next()
      else if (k === 'ArrowLeft' && e.shiftKey) s.prev()
      else if (k === 'ArrowRight' && s.currentUid) s.seek(Math.min(s.duration || Infinity, s.position + 5))
      else if (k === 'ArrowLeft' && s.currentUid) s.seek(Math.max(0, s.position - 5))
      else if (k === 'ArrowUp' && !(e.target instanceof HTMLInputElement)) s.setVolume(s.volume + 0.05)
      else if (k === 'ArrowDown' && !(e.target instanceof HTMLInputElement)) s.setVolume(s.volume - 0.05)
      else if (k === 'm' || k === 'M') s.toggleMute()
      else if (k === 's' || k === 'S') s.toggleShuffle()
      else if (k === 'r' || k === 'R') s.cycleRepeat()
      else handled = false
      if (handled) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}
