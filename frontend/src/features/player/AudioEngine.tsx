import { useEffect, useRef } from 'react'
import { useQueueMetaStore } from './queueMeta'
import { artworkUrl, prefetchTrack } from '../../lib/api'
import { canPlay, registeredMediaActions, streamUrl, useKeyboardShortcuts } from './media'
import { usePlayerStore } from './playerStore'
import { type TrackLite, useTrackMeta } from './queueMeta'
import { registerAudioElement, setOutputBoost } from '../cinema/audioAnalysis'

/** Explica un error de reproducción consultando el backend (el elemento <audio> no expone
 *  el código HTTP). Pide un solo byte. */
async function diagnose(id: string): Promise<{ message: string; unavailable: boolean }> {
  try {
    const r = await fetch(streamUrl(id), { headers: { Range: 'bytes=0-0' }, credentials: 'same-origin' })
    if (r.ok) return { message: 'El navegador no pudo decodificar este archivo (formato o códec no compatible, o archivo dañado).', unavailable: false }
    const body = await r.json().catch(() => null)
    const d = body?.detail
    const msg = typeof d === 'string' ? d : d?.message
    if (r.status === 401) return { message: 'La autorización de Google caducó o se revocó. Vuelve a conectar tu cuenta.', unavailable: false }
    if (r.status === 404) return { message: msg ?? 'La canción ya no existe en Google Drive.', unavailable: false }
    if (r.status === 410) return { message: 'La canción ya no está disponible en Google Drive.', unavailable: true }
    if (r.status === 429) return { message: 'Google Drive limitó temporalmente las descargas. Inténtalo en unos segundos.', unavailable: false }
    return { message: msg ?? `Google Drive respondió ${r.status}.`, unavailable: false }
  } catch {
    return { message: 'Error de red: no se pudo contactar con el backend local.', unavailable: false }
  }
}

/** Instancia ÚNICA de audio para toda la aplicación (montar una sola vez en el Shell). */
export function AudioEngine() {
  const ref = useRef<HTMLAudioElement>(null)
  const current = usePlayerStore((s) => s.queue.find((q) => q.uid === s.currentUid) ?? null)
  const currentUid = usePlayerStore((s) => s.currentUid)
  const wantsPlay = usePlayerStore((s) => s.wantsPlay)
  const volume = usePlayerStore((s) => s.volume)
  const muted = usePlayerStore((s) => s.muted)
  const seekRequest = usePlayerStore((s) => s.seekRequest)
  const rate = usePlayerStore((s) => s.speedFor(current?.id))
  const report = usePlayerStore((s) => s.report)
  const restoreAt = useRef<number | null>(null)
  const recovery = useRef<{ uid: string | null; n: number; resumedAt: number }>({ uid: null, n: 0, resumedAt: -1 })
  const reloadNonce = usePlayerStore((s) => s.reloadNonce)

  useEffect(() => {
    const audio = ref.current
    if (audio) return registerAudioElement(audio)
  }, [])

  // Siguiente canción precargada (inicio en el backend) para que el cambio no espere a Drive.
  // Precarga del inicio (1 MB) de las 2 siguientes y la anterior. Drive tarda ~0,75 s (FLAC
  // ~1,4 s) en dar el primer byte: medido; con el inicio ya en el backend, el cambio no lo
  // espera. Cadena estable: los tics de posición no relanzan nada.
  const warmKey = usePlayerStore((s) => {
    const id = (u?: string) => (u ? s.queue.find((q) => q.uid === u)?.id ?? '' : '')
    const up = s.upcoming()
    return [id(up[0]), id(s.history.at(-1)), id(up[1])].join('|')
  })
  useEffect(() => {
    if (!current || !wantsPlay) return
    const [n1, prev, n2] = warmKey.split('|')
    const timers = [[n1, 250], [prev, 900], [n2, 1600]].filter(([id]) => id).map(([id, ms]) => setTimeout(() => void prefetchTrack(id as string), ms as number))
    return () => timers.forEach(clearTimeout)
  }, [warmKey, current, wantsPlay])

  // Fundido de SONIDO (pausar, reanudar, siguiente, anterior): multiplica el volumen del
  // elemento por `fade` (0..1) con una rampa corta; nunca toca el volumen guardado.
  const fade = useRef({ k: 1, raf: 0, token: 0 })
  const applyVolume = () => { const a = ref.current; if (a) a.volume = Math.min(1, usePlayerStore.getState().volume) * fade.current.k }
  const rampTo = (target: number, ms: number): Promise<boolean> => {
    const f = fade.current
    cancelAnimationFrame(f.raf)
    const token = ++f.token
    const from = f.k
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (ms <= 0 || from === target || reduce || typeof requestAnimationFrame !== 'function') { f.k = target; applyVolume(); return Promise.resolve(true) }
    const t0 = performance.now()
    return new Promise((resolve) => {
      const step = (now: number) => {
        if (token !== f.token) return resolve(false) // otra orden lo sustituyó
        const p = Math.min(1, Math.max(0, (now - t0) / ms)) // marcas de tiempo anteriores al inicio: 0
        f.k = from + (target - from) * (p * p * (3 - 2 * p))
        applyVolume()
        if (p < 1) f.raf = requestAnimationFrame(step)
        else resolve(true)
      }
      f.raf = requestAnimationFrame(step)
    })
  }
  // En pruebas unitarias (jsdom) sin rampas: comprueban el volumen exacto de inmediato.
  const instantFades = import.meta.env.MODE === 'test'
  const playOrder = useRef(0)
  const FADE_OUT = instantFades ? 0 : 220, FADE_IN = instantFades ? 0 : 380

  // Cambio de canción: nueva URL. El navegador aborta la petición anterior y el backend
  // cierra la conexión con Drive (cancelación real, sin descargas en segundo plano).
  useEffect(() => {
    const a = ref.current
    if (!a) return
    if (!current) {
      a.removeAttribute('src')
      a.load()
      return
    }
    const known = knownExtension(current.id)
    if (known && !canPlay(known, a)) {
      a.removeAttribute('src')
      report({ status: 'error', wantsPlay: false, error: `Este navegador no reproduce archivos .${known}.` })
      return
    }
    const st = usePlayerStore.getState()
    restoreAt.current = st.position > 0 && !st.wantsPlay ? st.position : null // cola restaurada: volver a su posición
    recovery.current = { uid: null, n: 0, resumedAt: -1 } // cada reproducción empieza con reintentos nuevos
    const swap = () => { a.src = streamUrl(current.id); a.load() }
    // Sonando: la canción anterior se desvanece antes de cambiar (la nueva entrará con fundido).
    // Cambio inmediato: sin esperar un fundido de salida (eran ~0,2 s de silencio extra);
    // la nueva canción empieza ya y entra con su fundido.
    if (!a.paused) { fade.current.k = 0; applyVolume() }
    swap()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUid, reloadNonce])

  useEffect(() => {
    const a = ref.current
    if (!a || !current || !a.src) return
    if (wantsPlay) {
      const switching = a.currentTime < 0.5
      if (a.paused) { fade.current.k = switching ? 0.7 : 0; applyVolume() }
      // Solo la orden vigente cuenta: una promesa de una pista anterior (o resuelta tras
      // pausar) no programa rampas, ni pausa, ni marca error en la canción actual.
      const order = ++playOrder.current
      const uid = usePlayerStore.getState().currentUid
      const current_ = () => order === playOrder.current && usePlayerStore.getState().currentUid === uid && usePlayerStore.getState().wantsPlay
      a.play().then(() => { if (current_()) void rampTo(1, switching && !instantFades ? 90 : FADE_IN) }).catch((e: DOMException) => {
        if (!current_()) return
        fade.current.k = 1; applyVolume()
        if (e?.name === 'NotAllowedError') report({ status: 'paused', error: null })
        else if (e?.name !== 'AbortError') report({ status: 'error', wantsPlay: false })
      })
    } else {
      playOrder.current++ // invalida promesas de play pendientes
      if (!a.paused) {
        // Pausa: el sonido se apaga suavemente y luego se detiene.
        void rampTo(0, FADE_OUT).then((done) => { if (done && !usePlayerStore.getState().wantsPlay) { a.pause(); fade.current.k = 1; applyVolume() } })
      } else a.pause()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsPlay, currentUid, current, report, reloadNonce])

  // Hasta 100 %: volumen nativo del elemento. Por encima, el elemento al máximo y el
  // excedente (hasta 200 %) lo aplica la ganancia de Web Audio, con limitador.
  useEffect(() => {
    applyVolume()
    void setOutputBoost(Math.max(1, volume))
  }, [volume])
  useEffect(() => {
    if (ref.current) ref.current.muted = muted
  }, [muted])
  useEffect(() => {
    const a = ref.current
    if (!a) return
    a.playbackRate = rate
    a.defaultPlaybackRate = rate
    a.preservesPitch = true // mantiene el tono al cambiar la velocidad (Chrome, Edge, Firefox)
  }, [rate, currentUid])
  useEffect(() => {
    const a = ref.current
    if (a && seekRequest && Number.isFinite(seekRequest.t)) {
      try {
        a.currentTime = seekRequest.t // el navegador pide un nuevo rango (HTTP 206)
      } catch {
        /* sin metadatos todavía */
      }
    }
  }, [seekRequest])

  const meta = useTrackMeta(current?.id)
  // Si el formato se conoce después (metadatos aún no cargados al empezar), se comprueba entonces.
  useEffect(() => {
    const a = ref.current
    if (!a || !meta || meta.id !== current?.id || canPlay(meta.extension, a)) return
    a.removeAttribute('src')
    a.load()
    report({ status: 'error', wantsPlay: false, error: `Este navegador no reproduce archivos .${meta.extension}.` })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta?.extension, current?.id])
  useMediaSession(meta)
  useKeyboardShortcuts()

  // Archivos con tramas dañadas (p. ej. MP3 de conversores web): Chromium aborta TODA la
  // reproducción ante varias tramas que no decodifica, aunque el resto suene bien. En vez de
  // perder la canción, se recarga la misma fuente y se continúa justo después del punto roto
  // (salto de ~0,6 s). Máximo 4 veces por canción; después, el diagnóstico habitual.
  const recoverDecode = (a: HTMLAudioElement): boolean => {
    const s = usePlayerStore.getState()
    if (a.error?.code !== 3 /* MEDIA_ERR_DECODE */ || !s.currentUid) return false
    if (recovery.current.uid !== s.currentUid) recovery.current = { uid: s.currentUid, n: 0, resumedAt: -1 }
    if (recovery.current.n >= 4) return false
    recovery.current.n++
    const at = /timestamp=(\d+)/.exec(a.error.message ?? '')
    const failedAt = at ? Number(at[1]) / 1e6 : a.currentTime
    const duration = Number.isFinite(a.duration) ? a.duration : s.duration
    // Vuelve a fallar justo después de reanudar: el daño continúa (p. ej. basura al final del
    // archivo; la duración estimada incluye ese tramo). Cerca del final, se da por terminada;
    // si no, se salta más lejos.
    const consecutive = recovery.current.resumedAt >= 0 && failedAt - recovery.current.resumedAt < 1.5
    const resume = Math.max(failedAt, a.currentTime) + (consecutive ? 5 : 0.6)
    recovery.current.resumedAt = resume
    if (duration && (resume >= duration - 0.3 || (consecutive && duration - failedAt < 20))) {
      // El daño está al final: se da la canción por terminada (respeta «repetir»).
      if (s.repeat === 'one') { recovery.current = { uid: null, n: 0, resumedAt: -1 }; restoreAt.current = 0; a.load(); void a.play().catch(() => {}) } else s.next(true)
      return true
    }
    restoreAt.current = resume
    report({ status: 'loading', error: null })
    a.load()
    if (s.wantsPlay) void a.play().catch(() => {})
    return true
  }

  const onError = () => {
    const id = usePlayerStore.getState().current()?.id
    if (!id || !ref.current?.getAttribute('src')) return
    if (recoverDecode(ref.current)) return
    if (ref.current.error?.code === 3 && recovery.current.n > 0) {
      // Ya se saltaron varios tramos dañados: no es un códec no soportado, es el archivo.
      report({ status: 'error', wantsPlay: false, error: 'Este archivo tiene demasiados tramos dañados (el navegador no puede decodificarlos). Prueba a volver a convertirlo o descargarlo.' })
      return
    }
    report({ status: 'error', error: 'Cargando diagnóstico…' })
    void diagnose(id).then((error) => {
      const s = usePlayerStore.getState()
      if (s.current()?.id !== id) return
      if (error.unavailable && s.currentUid) {
        s.remove(s.currentUid)
        if (usePlayerStore.getState().current()?.id !== id) return
      }
      report({ status: 'error', wantsPlay: false, error: error.message })
    })
  }

  return (
    <audio
      ref={ref}
      preload="metadata"
      data-testid="nz-audio"
      onLoadedMetadata={(e) => {
        report({ duration: Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0 })
        if (restoreAt.current != null) {
          e.currentTarget.currentTime = restoreAt.current
          restoreAt.current = null
        }
      }}
      onDurationChange={(e) => Number.isFinite(e.currentTarget.duration) && report({ duration: e.currentTarget.duration })}
      onTimeUpdate={(e) => report({ position: e.currentTarget.currentTime })}
      onProgress={(e) => {
        const b = e.currentTarget.buffered
        if (b.length) report({ buffered: b.end(b.length - 1) })
      }}
      onWaiting={() => usePlayerStore.getState().wantsPlay && report({ status: 'loading' })}
      onLoadStart={() => usePlayerStore.getState().wantsPlay && report({ status: 'loading' })}
      onPlaying={() => report({ status: 'playing', error: null })}
      onPause={() => usePlayerStore.getState().status !== 'error' && report({ status: 'paused' })}
      onEnded={(e) => {
        const s = usePlayerStore.getState()
        if (s.repeat === 'one') {
          recovery.current = { uid: null, n: 0, resumedAt: -1 } // nueva vuelta: reintentos nuevos
          e.currentTarget.currentTime = 0 // repetir canción: sin volver a pedir la cola
          void e.currentTarget.play().catch(() => {})
        } else s.next(true)
      }}
      onError={onError}
    />
  )
}

function useMediaSession(meta: TrackLite | null) {
  const currentUid = usePlayerStore((s) => s.currentUid)
  const wantsPlay = usePlayerStore((s) => s.wantsPlay)
  const status = usePlayerStore((s) => s.status)
  const position = usePlayerStore((s) => s.position)
  const duration = usePlayerStore((s) => s.duration)
  const currentTrackId = usePlayerStore((s) => s.current()?.id)
  const rate = usePlayerStore((s) => s.speedFor(currentTrackId))

  // Registro persistente de acción multimedia (play, pause, next, prev, etc.)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    const s = usePlayerStore.getState
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => s().play()],
      ['pause', () => s().pause()],
      ['previoustrack', () => s().prev()],
      ['nexttrack', () => s().next()],
      ['stop', () => s().stop()],
      ['seekto', (d) => d.seekTime != null && s().seek(d.seekTime)],
      ['seekbackward', (d) => s().seek(Math.max(0, s().position - (d.seekOffset ?? 5)))],
      ['seekforward', (d) => s().seek(Math.min(s().duration || Infinity, s().position + (d.seekOffset ?? 5)))],
    ]
    for (const [a, h] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(a, h)
        registeredMediaActions.add(a)
      } catch {
        /* acción no soportada por el navegador */
      }
    }
    return () => {
      for (const [a] of handlers) {
        registeredMediaActions.delete(a)
        try {
          navigator.mediaSession.setActionHandler(a, null)
        } catch {
          /* ignorar al desmontar */
        }
      }
    }
  }, [])

  // Sincronizar el estado de reproducción (playbackState) para que el navegador y el SO
  // no desconecten los atajos de teclado multimedia globales al cambiar de ventana.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    if (!currentUid || status === 'idle') {
      navigator.mediaSession.playbackState = 'none'
    } else if (wantsPlay) {
      navigator.mediaSession.playbackState = 'playing'
    } else {
      navigator.mediaSession.playbackState = 'paused'
    }
  }, [currentUid, status, wantsPlay])

  // Metadatos en el SO. No se destruyen (null) entre canciones para no perder el gancho multimedia.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return
    if (!currentUid) {
      navigator.mediaSession.metadata = null
      return
    }
    if (meta) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: meta.title || 'Pista de audio',
        artist: meta.artist ?? '',
        album: meta.album ?? '',
        artwork: meta.artwork_hash ? [{ src: artworkUrl(meta, 'large')!, sizes: '640x640', type: 'image/webp' }] : [],
      })
    }
  }, [meta, currentUid])

  // Notificar posición y duración al transportador del SO
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) return
    if (duration > 0 && Number.isFinite(position) && position >= 0) {
      try {
        navigator.mediaSession.setPositionState({
          duration: Math.max(0, duration),
          playbackRate: rate > 0 ? rate : 1,
          position: Math.min(Math.max(0, position), duration),
        })
      } catch {
        /* ignorar errores transitorios de cálculo */
      }
    }
  }, [position, duration, rate])
}


const knownExtension = (id: string) => useQueueMetaStore.getState().meta[id]?.extension ?? null
