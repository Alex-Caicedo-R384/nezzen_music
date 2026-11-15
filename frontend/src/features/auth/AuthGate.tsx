import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { completeAuth } from '../../lib/api'
import { useSession } from './useSession'
import { WelcomeScreen } from './WelcomeScreen'

export interface AuthNotice {
  ok: boolean
  text: string
}

const MESSAGES: Record<string, AuthNotice> = {
  connected: { ok: true, text: 'Sesión iniciada con Google.' },
  picked: { ok: true, text: 'Selección de Google Drive recibida. Sincronizando…' },
  edited: { ok: true, text: 'Permiso concedido para editar en Google Drive.' },
  cancelled: { ok: false, text: 'Cancelaste la autorización en Google. No se conectó ninguna cuenta.' },
}

/** Lee y limpia de la URL el resultado del flujo OAuth (?auth=...). */
function readNotice(): AuthNotice | null {
  const p = new URLSearchParams(window.location.search)
  const auth = p.get('auth')
  if (!auth) return null
  return MESSAGES[auth] ?? { ok: false, text: `No se pudo completar el inicio de sesión (${p.get('reason') ?? 'error'}).` }
}

/** Si Google redirige a la raíz (cliente de escritorio sin ruta), se reenvían code/state
 *  al backend. Nunca se manejan tokens en JavaScript. */
function readRelay() {
  const p = new URLSearchParams(window.location.search)
  if (!p.get('state') || (!p.get('code') && !p.get('error'))) return null
  return { code: p.get('code') ?? undefined, state: p.get('state') ?? undefined, error: p.get('error') ?? undefined, picked_file_ids: p.get('picked_file_ids') ?? undefined }
}

export function AuthGate({ children }: { children: (notice: AuthNotice | null, dismiss: () => void) => ReactNode }) {
  const qc = useQueryClient()
  const [notice, setNotice] = useState<AuthNotice | null>(readNotice)
  const [relay] = useState(readRelay)
  const [relaying, setRelaying] = useState(!!relay)
  const started = useRef(false)
  const session = useSession()

  useEffect(() => {
    if (window.opener && window.location.search) {
      const p = new URLSearchParams(window.location.search)
      const auth = p.get('auth')
      if (auth) {
        try {
          window.opener.postMessage({ type: 'NEZZEN_AUTH_SUCCESS', auth }, window.location.origin)
          window.close()
          return
        } catch {
          // ignore
        }
      }
    }
    if (window.location.search && (notice || relay)) window.history.replaceState(null, '', window.location.pathname)
    if (!relay || started.current) return
    started.current = true
    completeAuth(relay)
      .then(() => {
        if (window.opener) {
          try {
            window.opener.postMessage({ type: 'NEZZEN_AUTH_SUCCESS', auth: 'connected' }, window.location.origin)
            window.close()
            return
          } catch {
            // ignore
          }
        }
        setNotice(MESSAGES.connected)
      })
      .catch((e: Error) => setNotice({ ok: false, text: e.message }))
      .finally(() => {
        setRelaying(false)
        void qc.invalidateQueries({ queryKey: ['session'] })
      })
  }, [notice, relay, qc])

  if (relaying || session.isPending) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-muted" role="status">
        <Loader2 size={18} className="animate-spin" /> {relaying ? 'Completando el inicio de sesión…' : 'Cargando…'}
      </div>
    )
  }
  if (!session.data?.authenticated) return <WelcomeScreen notice={notice} />
  return <>{children(notice, () => setNotice(null))}</>
}
