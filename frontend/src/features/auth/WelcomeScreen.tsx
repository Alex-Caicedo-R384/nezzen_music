import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Check, Eye, Loader2, Lock, ShieldCheck, X } from 'lucide-react'
import { useState } from 'react'
import { authStartUrl, fetchProviders } from '../../lib/api'
import type { AuthProvider } from '../../types/api'
import { PrivacyDialog } from './PrivacyDialog'

const LOGO = 'polygon(0 100%, 0 0, 28% 0, 72% 62%, 72% 0, 100% 0, 100% 100%, 72% 100%, 28% 38%, 28% 100%)'

export function WelcomeScreen({ notice }: { notice?: { ok: boolean; text: string } | null }) {
  const { data, isPending, error } = useQuery({ queryKey: ['auth-providers'], queryFn: ({ signal }) => fetchProviders(signal) })
  const [privacy, setPrivacy] = useState(false)
  const [busy, setBusy] = useState(false)
  const providers = data?.providers ?? []
  const primary = providers.find((p) => p.profile === data?.default_profile)
  const secondary = providers.filter((p) => p.available && p.profile !== primary?.profile)
  const community = providers.find((p) => p.profile === 'community')

  return (
    <div className="nz-scroll flex h-full items-center justify-center overflow-y-auto px-4 py-10">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(60rem_30rem_at_50%_-10%,var(--accent-soft),transparent)]" aria-hidden />
      <main className="relative w-full max-w-[440px]" aria-labelledby="welcome-title">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-5 size-14 rounded-2xl shadow-[0_14px_40px_-10px_var(--accent)]" style={{ clipPath: LOGO, background: 'linear-gradient(140deg, oklch(0.78 0.15 var(--accent-h)), oklch(0.52 0.2 calc(var(--accent-h) + 30)))' }} aria-hidden />
          <h1 id="welcome-title" className="font-[family-name:var(--font-display)] text-[30px] font-semibold tracking-tight">Nezzen Music</h1>
          <p className="mt-2 max-w-sm text-[14px] text-muted">Tu música de Google Drive en un reproductor rápido y elegante que se ejecuta en tu propio equipo.</p>
        </div>

        {notice && (
          <p role="alert" className={`mb-4 flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] ${notice.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400' : 'border-red-500/30 bg-red-500/10 text-red-400'}`}>
            {notice.ok ? <Check size={14} className="mt-px shrink-0" /> : <AlertTriangle size={14} className="mt-px shrink-0" />} {notice.text}
          </p>
        )}

        <section className="nz-glass-strong rounded-3xl p-6">
          {isPending ? (
            <p className="flex items-center justify-center gap-2 py-8 text-muted"><Loader2 size={16} className="animate-spin" /> Comprobando configuración…</p>
          ) : error ? (
            <p className="py-6 text-center text-red-400">No se pudo contactar con el backend local. ¿Está corriendo <code>docker compose up</code>?</p>
          ) : primary?.available ? (
            <>
              <a
                href={authStartUrl({ profile: primary.profile })}
                onClick={() => setBusy(true)}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-fg text-[14px] font-medium text-bg transition hover:opacity-90"
              >
                {busy ? <Loader2 size={16} className="animate-spin" /> : null}
                Continuar con Google
              </a>
              <Permissions provider={primary} />
              {primary.profile === 'developer' && (
                <p className="mt-3 text-center text-[11px] text-faint">Modo Developer: usando tus propias credenciales OAuth.</p>
              )}
              {primary.profile === 'community' && !primary.verified && (
                <p className="mt-3 flex items-start gap-1.5 text-[11px] text-amber-500">
                  <AlertTriangle size={12} className="mt-px shrink-0" />
                  Google puede mostrar el aviso «Google no ha verificado esta aplicación» mientras la verificación del proyecto esté pendiente.
                </p>
              )}
              {secondary.map((p) => (
                <a key={p.profile} href={authStartUrl({ profile: p.profile })} className="mt-3 block text-center text-[12px] text-muted underline-offset-2 hover:text-fg hover:underline">
                  Usar credenciales {p.profile === 'developer' ? 'de desarrollador' : 'comunitarias'}
                </a>
              ))}
            </>
          ) : (
            <Unavailable community={community} />
          )}
        </section>

        <p className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[12px] text-faint">
          <span className="flex items-center gap-1"><Lock size={12} /> Sin servidores de Nezzen</span>
          <span aria-hidden>·</span>
          <button className="underline-offset-2 hover:text-fg hover:underline" onClick={() => setPrivacy(true)}>Política de privacidad</button>
        </p>
      </main>
      <PrivacyDialog open={privacy} onOpenChange={setPrivacy} privacyUrl={primary?.privacy_url} />
    </div>
  )
}

function Permissions({ provider }: { provider: AuthProvider }) {
  return (
    <div className="mt-5 space-y-3 text-[12px]">
      <p className="text-[11px] font-medium uppercase tracking-wider text-faint">Google te pedirá permiso para</p>
      <div className="flex gap-2.5">
        <Eye size={15} className="mt-0.5 shrink-0 text-accent" />
        <div>
          <p className="text-fg">{provider.permission_summary}</p>
          <p className="mt-0.5 text-muted">{provider.permission_details}</p>
          <p className="mt-1 font-mono text-[10px] text-faint">{provider.scope}</p>
        </div>
      </div>
      <div className="flex gap-2.5">
        <ShieldCheck size={15} className="mt-0.5 shrink-0 text-emerald-500" />
        <p className="text-muted">Nunca puede modificar, mover ni borrar tus archivos. Los tokens se quedan en tu equipo, fuera del navegador.</p>
      </div>
      <div className="flex gap-2.5">
        <X size={15} className="mt-0.5 shrink-0 text-faint" />
        <p className="text-muted">Puedes revocar el acceso cuando quieras desde Nezzen o desde tu cuenta de Google.</p>
      </div>
    </div>
  )
}

function Unavailable({ community }: { community?: AuthProvider }) {
  return (
    <div className="space-y-3 text-[13px]">
      <button disabled className="flex h-11 w-full cursor-not-allowed items-center justify-center rounded-full bg-hover text-[14px] font-medium text-faint">
        Continuar con Google
      </button>
      <p className="font-medium text-fg">El inicio de sesión todavía no está disponible en esta instalación.</p>
      <p className="text-muted">
        <strong className="text-fg">Community (pendiente):</strong> {community?.reason ?? 'El cliente OAuth comunitario no está distribuido.'}
      </p>
      <p className="text-muted">
        <strong className="text-fg">Developer:</strong> crea tu propio cliente OAuth en Google Cloud y define <code>NEZZEN_GOOGLE_CLIENT_ID</code> en
        <code> .env</code>. Guía: <code>docs/DEVELOPER_OAUTH.md</code>.
      </p>
    </div>
  )
}
