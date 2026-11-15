import { AnimatePresence, motion, type Transition } from 'motion/react'
import { ListEnd, Repeat1, RotateCcw, Shuffle, SkipForward } from 'lucide-react'
import { useMotionPolicy } from '../../components/motion/useMotionPolicy'
import { EASE } from '../../lib/motion'
import { formatDuration } from '../../lib/format'
import { cn } from '../../lib/utils'
import { TrackArtwork } from '../library/Artwork'
import { usePlayerStore } from '../player/playerStore'
import { useTrackMeta } from '../player/queueMeta'

/** Ventana visual de la cola REAL (no se inventa el orden):
 *  - `upcoming()` del reproductor: respeta el aleatorio ya resuelto y las «a continuación».
 *  - Repetir todo sin aleatorio: al acabar, sigue por el inicio de la cola (lo que hará next()).
 *  - Repetir todo con aleatorio, al final: next() baraja de nuevo → no se anticipa ningún orden.
 *  - Repetir uno: la siguiente reproducción es la propia canción actual.
 *  El selector devuelve una cadena estable: los tics de posición no provocan renders. */
type Mode = 'next' | 'repeat-one' | 'end' | 'reshuffle' | 'empty'
interface Item { uid: string; id: string; wrapped: boolean }

function useUpNext(limit: number): { mode: Mode; items: Item[]; currentId: string | null } {
  const key = usePlayerStore((s) => {
    if (!s.currentUid) return 'empty|'
    const byUid = new Map(s.queue.map((q) => [q.uid, q.id]))
    const up = s.upcoming()
    const out: string[] = up.slice(0, limit).map((u) => `${u}:${byUid.get(u)}:0`)
    if (s.repeat === 'all' && !s.shuffle && out.length < limit) {
      for (const q of s.queue) { if (out.length >= limit) break; out.push(`${q.uid}:${q.id}:1`) }
    }
    const mode: Mode = s.repeat === 'one' ? 'repeat-one' : out.length ? 'next' : s.repeat === 'all' && s.shuffle ? 'reshuffle' : 'end'
    return `${mode}|${byUid.get(s.currentUid) ?? ''}|${out.join(',')}`
  })
  const [mode, currentId, list] = key.split('|')
  const items = list ? list.split(',').map((t) => { const [uid, id, w] = t.split(':'); return { uid, id, wrapped: w === '1' } }) : []
  // Una entrada puede repetirse al envolver con colas cortas: claves únicas por posición.
  const seen = new Map<string, number>()
  return { mode: mode as Mode, currentId: currentId || null, items: items.map((it) => { const n = seen.get(it.uid) ?? 0; seen.set(it.uid, n + 1); return n ? { ...it, uid: `${it.uid}~${n}` } : it }) }
}

/** Posición de cada portada en el abanico: la siguiente al frente; las demás asoman detrás,
 *  hacia la derecha y arriba, cada vez más pequeñas, tenues y giradas (profundidad). */
function slot(i: number) {
  if (i === 0) return { x: 0, y: 0, scale: 1, opacity: 1, rotate: 0, zIndex: 10 }
  return { x: 44 + (i - 1) * 30, y: -(5 + (i - 1) * 3), scale: 0.86 - (i - 1) * 0.06, opacity: Math.max(0.28, 0.88 - (i - 1) * 0.16), rotate: 2.5 + (i - 1) * 1.5, zIndex: 10 - i }
}

function Cover({ id, size, className }: { id: string; size: number; className?: string }) {
  const t = useTrackMeta(id)
  return t ? <TrackArtwork track={t} variant="large" size={size} className={cn('cinema-upnext-art', className)} /> : <span className={cn('cinema-upnext-art cinema-upnext-art-empty', className)} style={{ width: size, height: size }} />
}

/** «Empieza en 1:42»: segundos restantes de la actual (se recalcula 1 vez por segundo). */
function Countdown() {
  const left = usePlayerStore((s) => (s.duration > 0 && s.wantsPlay ? Math.max(0, Math.ceil((s.duration - s.position) / (s.speedFor(s.current()?.id) || 1))) : -1))
  if (left < 0) return null
  return <span className="cinema-upnext-count" aria-label={`Empieza en ${formatDuration(left * 1000)}`}>en {formatDuration(left * 1000)}</span>
}

function Later({ ids }: { ids: string[] }) {
  return <p className="cinema-upnext-later">Luego: {ids.map((id, i) => <LaterTitle key={`${id}${i}`} id={id} last={i === ids.length - 1} />)}</p>
}
function LaterTitle({ id, last }: { id: string; last: boolean }) {
  const t = useTrackMeta(id)
  return <span>{t?.title ?? '…'}{last ? '' : ' · '}</span>
}

function NextText({ id, label, wrapped, showText, countdown = false }: { id: string; label: string; wrapped: boolean; showText: boolean; countdown?: boolean }) {
  const t = useTrackMeta(id)
  return <div className="cinema-upnext-text">
    <span className="cinema-upnext-label">{wrapped ? <><RotateCcw size={12} aria-hidden /> Vuelve a empezar</> : label}{countdown && <Countdown />}</span>
    {showText && <>
      <p className="cinema-upnext-title">{t?.title ?? 'Cargando…'}</p>
      <p className="cinema-upnext-sub">{t?.artist ?? 'Artista desconocido'}{t?.duration_ms ? <span> · {formatDuration(t.duration_ms)}</span> : null}</p>
    </>}
  </div>
}

export function CinemaUpNext({ variant, count = 4, showText = true }: { variant: 'immersive' | 'compact'; count?: number; showText?: boolean }) {
  const limit = variant === 'compact' ? 4 : Math.min(7, Math.max(2, count) + 1)
  const { mode, items, currentId } = useUpNext(limit)
  const policy = useMotionPolicy()
  const { next, playUid } = usePlayerStore.getState()
  if (mode === 'empty') return null
  const move: Transition = policy.instant ? { duration: 0 } : { duration: policy.lite ? 0.3 : 0.65, ease: EASE.cinema }
  // La siguiente «asciende» hacia la portada principal (arriba a la izquierda) al pasar a sonar.
  const exitUp = policy.instant ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, x: -70, y: -50, scale: 1.18, transition: { duration: 0.55, ease: EASE.cinema } }

  if (mode === 'end' || mode === 'reshuffle') {
    return <div className={cn('cinema-upnext', `cinema-upnext-${variant}`, 'cinema-upnext-state')} role="note">
      {mode === 'end' ? <ListEnd size={18} aria-hidden /> : <Shuffle size={18} aria-hidden />}
      <span>{mode === 'end' ? 'Fin de la cola: no hay siguiente canción' : 'Al terminar empieza una nueva vuelta aleatoria'}</span>
    </div>
  }

  // Repetir uno: la «siguiente» es la propia canción; la cola real queda detrás, atenuada.
  const repeatOne = mode === 'repeat-one'
  const front: Item | null = repeatOne ? (currentId ? { uid: `repeat:${currentId}`, id: currentId, wrapped: false } : null) : items[0] ?? null
  const behind = (repeatOne ? items : items.slice(1)).slice(0, variant === 'compact' ? 3 : Math.max(1, count) )
  if (!front) return null
  const label = repeatOne ? 'Se repetirá esta canción' : 'A continuación'

  if (variant === 'compact') {
    return <section className="cinema-upnext cinema-upnext-compact" aria-label="Siguientes canciones">
      <button className="cinema-upnext-front" onClick={() => (repeatOne ? undefined : next())} disabled={repeatOne} aria-label={repeatOne ? label : `Saltar a la siguiente canción`}>
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span key={front.uid} className="cinema-upnext-front-art" initial={policy.instant ? false : { opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={exitUp} transition={move}>
            <Cover id={front.id} size={44} />
            {repeatOne && <span className="cinema-upnext-badge"><Repeat1 size={11} aria-hidden /></span>}
          </motion.span>
        </AnimatePresence>
        <NextText id={front.id} label={label} wrapped={front.wrapped} showText={showText} />
      </button>
      <ul className="cinema-upnext-mini" aria-label="Más adelante">
        <AnimatePresence initial={false}>
          {behind.map((it, i) => <motion.li key={it.uid} initial={policy.instant ? false : { opacity: 0, x: 10 }} animate={{ opacity: repeatOne ? 0.4 : 1 - i * 0.2, x: 0 }} exit={{ opacity: 0, transition: { duration: policy.instant ? 0 : 0.25 } }} transition={move} style={{ zIndex: 5 - i }}>
            <button onClick={() => playUid(it.uid.split('~')[0])} aria-label={`Reproducir ${i + 2}.ª de la cola`}><Cover id={it.id} size={26} /></button>
          </motion.li>)}
        </AnimatePresence>
      </ul>
    </section>
  }

  const all = [front, ...behind]
  return <section className={cn('cinema-upnext cinema-upnext-immersive', repeatOne && 'cinema-upnext-repeat')} aria-label="Siguientes canciones">
    {/* La tarjeta toma el color de la PRÓXIMA canción: su portada muy desenfocada de fondo. */}
    <AnimatePresence initial={false}>
      <motion.span key={`bg:${front.id}`} className="cinema-upnext-bg" aria-hidden initial={policy.instant ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: policy.instant ? 0 : 0.5 } }} transition={{ duration: policy.instant ? 0 : 0.8 }}>
        <Cover id={front.id} size={64} />
      </motion.span>
    </AnimatePresence>
    <div className="cinema-upnext-stack" style={{ width: 112 + (behind.length ? 44 + (behind.length - 1) * 30 : 0) }}>
      <AnimatePresence initial={false}>
        {/* Del fondo al frente: así el orden del DOM coincide con la profundidad. */}
        {all.map((it, i) => ({ it, i })).reverse().map(({ it, i }) => {
          const s = slot(i)
          const dim = repeatOne && i > 0
          return <motion.button
            key={it.uid}
            className={cn('cinema-upnext-card', i === 0 && 'cinema-upnext-card-front', i >= 3 && 'cinema-upnext-card-far')}
            style={{ zIndex: s.zIndex }}
            initial={policy.instant ? false : { ...slot(i + 1), opacity: 0 }}
            animate={{ x: s.x, y: s.y, scale: s.scale, rotate: s.rotate, opacity: dim ? s.opacity * 0.5 : s.opacity }}
            exit={i === 0 && !repeatOne ? exitUp : { opacity: 0, transition: { duration: policy.instant ? 0 : 0.3 } }}
            transition={move}
            onClick={() => (i === 0 ? (repeatOne ? undefined : next()) : playUid(it.uid.split('~')[0]))}
            aria-label={i === 0 ? (repeatOne ? label : 'Saltar a la siguiente canción') : `Reproducir la ${i + 1}.ª de la cola`}
            disabled={i === 0 && repeatOne}
            tabIndex={i === 0 ? 0 : -1}
            aria-hidden={i === 0 ? undefined : true}
          >
            <Cover id={it.id} size={112} />
            {i === 0 && !repeatOne && <span className="cinema-upnext-play" aria-hidden><SkipForward size={20} fill="currentColor" /></span>}
            {i === 0 && repeatOne && <span className="cinema-upnext-badge"><Repeat1 size={13} aria-hidden /></span>}
          </motion.button>
        })}
      </AnimatePresence>
    </div>
    <AnimatePresence initial={false} mode="wait">
      <motion.div key={front.uid} className="cinema-upnext-copy" initial={policy.instant ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: { duration: policy.instant ? 0 : 0.2 } }} transition={move}>
        <NextText id={front.id} label={label} wrapped={front.wrapped} showText={showText} countdown={!repeatOne} />
        {showText && behind.length > 0 && !repeatOne && <Later ids={behind.slice(0, 2).map((b) => b.id)} />}
      </motion.div>
    </AnimatePresence>
  </section>
}
