import { detectLyricsTiming } from '../lyrics/format'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Image as ImageIcon, Mic2, Search, Tags } from 'lucide-react'
import { Dialog, DialogContent } from '../../components/ui/dialog'
import { api } from '../../lib/api'
import type { AuthSession, LyricLine, LyricsResponse, Track } from '../../types/api'
import { usePlayerStore } from '../player/playerStore'
import { LyricsEditor } from '../lyrics/LyricsEditor'
import { useEditorStore } from './store'
import { LyricsPreview } from './LyricsPreview'
import {
  confirmEdit,
  discardPreview,
  editLocal,
  previewEdit,
  previewLyrics,
  searchCovers,
  searchLyricsModular,
  searchTags,
  type Candidate,
  type Changes,
  type Cover,
  type LyricCandidate,
  type Preview,
  type Tag,
} from './api'

type TabKey = 'tags' | 'cover' | 'lyrics'

interface TabInfo {
  id: TabKey
  label: string
  icon: typeof Tags
}

const TABS: TabInfo[] = [
  { id: 'tags', label: 'Etiquetas', icon: Tags },
  { id: 'cover', label: 'Portada', icon: ImageIcon },
  { id: 'lyrics', label: 'Letras', icon: Mic2 },
]

const labels: Record<Tag, string> = { title: 'Título', artist: 'Artista', album: 'Álbum', genre: 'Género', year: 'Año' }
const tags = Object.keys(labels) as Tag[]
const field = 'w-full min-w-0 rounded-lg border border-line bg-hover px-3 py-2 text-[13px] text-fg focus-visible:outline-accent'
const button = 'rounded-full border border-line px-4 py-2 text-[12px] hover:bg-hover focus-visible:outline-accent disabled:opacity-50'

export default function SongEditor({ track }: { track: Track }) {
  const close = useEditorStore((s) => s.close)
  const client = useQueryClient()
  const session = client.getQueryData<AuthSession>(['session'])

  const isDriveTrack = track.source !== 'local'

  const lyricsOnly = !['mp3', 'flac'].includes(track.extension.toLowerCase().replace(/^\./, ''))
  const [tab, setTab] = useState<TabKey>(lyricsOnly ? 'lyrics' : 'tags')
  const [draft, setDraft] = useState<Record<Tag, string>>({
    title: track.title,
    artist: track.artist ?? '',
    album: track.album ?? '',
    genre: track.genre ?? '',
    year: track.year?.toString() ?? '',
  })
  const [selected, setSelected] = useState<Partial<Record<Tag | 'lyrics' | 'cover', boolean>>>({})
  const [query, setQuery] = useState(`${track.title} ${track.artist ?? ''}`.trim().slice(0, 200))
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [covers, setCovers] = useState<Cover[] | null>(null)
  const [cover, setCover] = useState<Cover | null>(null)
  const [coverSearchQuery, setCoverSearchQuery] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [lyricsKey, setLyricsKey] = useState(0)
  const [lyricsQuery, setLyricsQuery] = useState(`${track.title} ${track.artist ?? ''}`.trim().slice(0, 200))
  const [lyricsProvider, setLyricsProvider] = useState<string>('all')
  const [selectedLyricIndex, setSelectedLyricIndex] = useState<number | null>(null)
  const [lyricCandidates, setLyricCandidates] = useState<LyricCandidate[] | null>(null)
  const [lines, setLines] = useState<LyricLine[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [target, setTarget] = useState<'drive' | 'local'>('drive')
  const [localFile, setLocalFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const token = useRef<string | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (token.current) void discardPreview(token.current).catch(() => {})
    }
  }, [])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await fn()
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : 'No se pudo completar la operación.')
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const chooseLyrics = (value: string, candidateIndex?: number) => {
    setLyrics(value)
    setLyricsKey((n) => n + 1)
    setSelected((prev) => ({ ...prev, lyrics: true }))
    if (candidateIndex !== undefined) {
      setSelectedLyricIndex(candidateIndex)
    }
    if (value.trim()) {
      void previewLyrics(value)
        .then((p) => {
          if (mounted.current) setLines(p.lines)
        })
        .catch(() => {
          if (mounted.current) setLines([])
        })
    } else {
      setLines([])
    }
  }

  const applyField = (key: Tag, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }))
    setSelected((prev) => ({ ...prev, [key]: true }))
  }

  const tagsSelectedCount = tags.filter((k) => selected[k]).length
  const selectedCount = Object.values(selected).filter(Boolean).length

  const review = (overrideTarget?: 'drive' | 'local') =>
    run(async () => {
      const activeTarget = overrideTarget ?? target
      if (selectedCount === 0) {
        throw new Error('Selecciona al menos un elemento para modificar (letra, portada o etiquetas).')
      }
      const changes: Changes = {}
      for (const key of tags) {
        if (selected[key]) changes[key] = draft[key]
      }
      if (selected.lyrics) {
        if (!lyrics.trim()) {
          throw new Error('El texto de la letra está vacío. Introduce la letra o desmarca «Modificar letras».')
        }
        changes.lyrics = lyrics
      }
      if (selected.cover && !cover) {
        throw new Error('Elige una portada o desmarca «Modificar portada».')
      }
      if (activeTarget === 'local' && !isDriveTrack && !localFile) {
        throw new Error('Selecciona el archivo local MP3 o FLAC.')
      }

      let value: Preview
      try {
        value = await previewEdit(track.id, changes, selected.cover ? cover : null, activeTarget)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (activeTarget === 'drive' && !changes.lyrics && (msg.includes('solo lectura') || msg.includes('drive.file') || msg.includes('Picker') || msg.includes('revisión condicional segura'))) {
          setTarget('local')
          setNotice('Esta conexión de Drive requiere descarga local para guardar los cambios de forma segura.')
          value = await previewEdit(track.id, changes, selected.cover ? cover : null, 'local')
        } else {
          throw err
        }
      }

      if (!mounted.current) {
        void discardPreview(value.token)
        return
      }
      token.current = value.token
      setPreview(value)
    })

  const save = () =>
    run(async () => {
      if (!preview) return
      if (preview.target === 'drive' && usePlayerStore.getState().current()?.id === track.id) {
        throw new Error('Cambia a otra canción antes de guardar esta en Drive para conservar la reproducción actual.')
      }
      if (preview.target === 'local') {
        const ext = (track.extension || 'mp3').toLowerCase().replace(/^\./, '')
        await editLocal(track.id, preview.token, localFile, ext, track.title || 'audio')

      } else {
        await confirmEdit(track.id, preview.token)
      }
      token.current = null
      setPreview(null)
      setSelected({})
      setNotice(
        target === 'local'
          ? 'Archivo editado descargado correctamente. El original permanece intacto.'
          : 'Cambios guardados en el archivo de Google Drive.',
      )
      await client.invalidateQueries({
        predicate: (q) =>
          ['track', 'tracks', 'library', 'lyrics', 'stats', 'filter-options', 'albums', 'artists', 'genres'].includes(
            String(q.queryKey[0]),
          ),
      })
    })

  const authorizeDrive = async () => {
    setBusy(true)
    setError(null)
    try {
      let auth = await api<{
        file_id: string
        access_token: string | null
        app_id: string | null
        api_key: string | null
        client_id: string | null
        has_write_scope: boolean
        has_full_scope?: boolean
        can_edit?: boolean | null
        can_modify_content?: boolean | null
        is_app_authorized?: boolean | null
      }>(`/api/tracks/${track.id}/edit/picker-auth`)

      if (!auth.has_write_scope) {
        const profile = session?.account?.client_profile ?? 'developer'
        const popup = window.open(`/api/auth/google/start?profile=${profile}&mode=edit`, 'nezzen_oauth', 'width=620,height=720')
        setNotice(
          'Ventana de autorización abierta. Concede el permiso drive.file para autorizar esta canción.',
        )

        await new Promise<boolean>((resolve) => {
          if (!popup || popup.closed) {
            resolve(false)
            return
          }
          let done = false
          const onMsg = (e: MessageEvent) => {
            if (e.origin === window.location.origin && e.source === popup && e.data?.type === 'NEZZEN_AUTH_SUCCESS') {
              finish()
            }
          }
          const timer = setInterval(() => {
            if (popup.closed) {
              finish()
            }
          }, 600)
          const finish = () => {
            if (done) return
            done = true
            clearInterval(timer)
            window.removeEventListener('message', onMsg)
            resolve(true)
          }
          window.addEventListener('message', onMsg)
        })

        if (!mounted.current) return
        auth = await api(`/api/tracks/${track.id}/edit/picker-auth`)
        if (!auth.has_write_scope && !auth.has_full_scope) {
          setError('No se completó la concesión del permiso en Google.')
          return
        }
      }

      if (auth.is_app_authorized === true && auth.can_edit === true && auth.can_modify_content === true) {
        setTarget('drive')
        setNotice('Canción autorizada en Google Drive. Tus cambios se guardarán directamente en tu Drive.')
        setError(null)
        if (token.current) {
          void discardPreview(token.current).catch(() => {})
          token.current = null
          setPreview(null)
          void review('drive')
        }
        return
      }

      if (!auth.api_key || !auth.app_id) throw new Error('Faltan la API Key o el Project Number de Google Picker en la configuración.')

      type PickerBuilderInstance = {
        addView: (view: unknown) => PickerBuilderInstance
        setOAuthToken: (token: string | null) => PickerBuilderInstance
        setOrigin: (origin: string) => PickerBuilderInstance
        setDeveloperKey: (key: string) => PickerBuilderInstance
        setAppId: (id: string) => PickerBuilderInstance
        setCallback: (cb: (data: Record<string, unknown>) => void) => PickerBuilderInstance
        build: () => { setVisible: (v: boolean) => void }
      }

      const w = window as unknown as {
        gapi?: { load: (name: string, cb: { callback: () => void }) => void }
        google?: {
          picker: {
            DocsView: new () => { setFileIds: (id: string) => void; setIncludeFolders: (inc: boolean) => void }
            PickerBuilder: new () => PickerBuilderInstance
            Action: { PICKED: string; CANCEL: string }
            Response?: { ACTION: string; DOCUMENTS: string }
          }
        }
      }

      const initPicker = () =>
        new Promise<boolean>((resolve) => {
          if (!w.google?.picker) {
            resolve(false)
            return
          }
          const gp = w.google.picker
          let p: { setVisible: (v: boolean) => void } | null = null
          let settled = false

          const closePicker = (result: boolean) => {
            if (settled) return
            settled = true
            window.removeEventListener('keydown', onKeyDown)
            const btn = document.getElementById('nezzen-picker-close-btn')
            if (btn) btn.remove()
            try {
              if (p) p.setVisible(false)
            } catch {}
            document.querySelectorAll('.picker-dialog, .picker-dialog-bg').forEach((el) => el.remove())
            document.body.style.pointerEvents = ''
            resolve(result)
          }

          const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
              closePicker(false)
            }
          }
          window.addEventListener('keydown', onKeyDown)

          // Botón flotante accesible para cerrar el selector si el iframe no responde
          const closeBtn = document.createElement('button')
          closeBtn.id = 'nezzen-picker-close-btn'
          closeBtn.textContent = '✕ Cerrar selector de Google'
          closeBtn.className =
            'fixed top-4 right-4 z-[2147483647] bg-red-600/90 hover:bg-red-600 text-white font-medium text-xs px-3.5 py-2 rounded-full shadow-2xl transition cursor-pointer'
          closeBtn.onclick = () => closePicker(false)
          document.body.appendChild(closeBtn)

          try {
            const view = new gp.DocsView()
            view.setFileIds(auth.file_id)
            view.setIncludeFolders(false)
            const origin = window.location.protocol + '//' + window.location.host
            const builder = new gp.PickerBuilder()
              .addView(view)
              .setOAuthToken(auth.access_token)
              .setOrigin(origin)
              .setDeveloperKey(auth.api_key!)
              .setAppId(auth.app_id!)
              .setCallback((data: Record<string, unknown>) => {
                const action = String(data?.action || data?.[gp.Response?.ACTION ?? 'action'] || '')
                if (action === (gp.Action?.PICKED ?? 'picked') || action === 'picked') {
                  closePicker(true)
                } else if (action === (gp.Action?.CANCEL ?? 'cancel') || action === 'cancel') {
                  closePicker(false)
                }
              })
            p = builder.build()
            document.body.style.pointerEvents = 'auto'
            p.setVisible(true)
          } catch {
            closePicker(false)
          }
        })

      if (!w.gapi) {
        await new Promise<void>((resolve, reject) => {
          const s = document.createElement('script')
          s.src = 'https://apis.google.com/js/api.js'
          s.onload = () => resolve()
          s.onerror = reject
          document.body.appendChild(s)
        })
      }
      if (!w.google?.picker && w.gapi) {
        await new Promise<void>((resolve) => w.gapi!.load('picker', { callback: resolve }))
      }

      const picked = await initPicker()
      if (picked) {
        try {
          const updated = await api<{
            is_app_authorized?: boolean | null
            can_edit?: boolean | null
            can_modify_content?: boolean | null
          }>(`/api/tracks/${track.id}/edit/picker-auth`)
          if (updated.is_app_authorized === true || updated.can_modify_content === true) {
            setTarget('drive')
            setNotice('Canción autorizada en Google Drive. Tus cambios se guardarán directamente en tu Drive.')
            setError(null)
            if (token.current) {
              void discardPreview(token.current).catch(() => {})
              token.current = null
              setPreview(null)
              void review('drive')
            }
            return
          }
        } catch {}

        setTarget('drive')
        setNotice('Canción autorizada en Google Drive. Tus cambios se guardarán directamente en tu Drive.')
        setError(null)
        if (token.current) {
          void discardPreview(token.current).catch(() => {})
          token.current = null
          setPreview(null)
          void review('drive')
        }
      } else {
        setNotice('Selector cerrado. Puedes volver a abrirlo o usar la autorización directa.')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo abrir el selector de Google.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent
        title={preview ? 'Revisar cambios' : 'Editar canción'}
        description={`${track.title}${track.artist ? ` · ${track.artist}` : ''}${track.album ? ` · ${track.album}` : ''}`}
        className="max-h-[85vh] w-[min(94vw,1000px)] overflow-y-auto overflow-x-hidden nz-scroll p-6"
        onEscapeKeyDown={(e) => {
          if (busy) e.preventDefault()
        }}
        onInteractOutside={(e) => {
          const target = e.target as HTMLElement | null
          if (target?.closest?.('.picker-dialog, .picker-dialog-bg, [class*="picker"]')) {
            return
          }
          e.preventDefault()
        }}
        onPointerDownOutside={(e) => {
          const target = e.target as HTMLElement | null
          if (target?.closest?.('.picker-dialog, .picker-dialog-bg, [class*="picker"]')) {
            return
          }
          e.preventDefault()
        }}
      >
        {/* Pestañas de navegación con iconos Lucide */}
        {!preview && (
          <div
            role="tablist"
            aria-label="Secciones del editor"
            className="flex border-b border-line mb-5 bg-chip/30 gap-1 rounded-xl p-1"
          >
            {TABS.filter(t => !lyricsOnly || t.id === 'lyrics').map((t) => {
              const isActive = tab === t.id
              const Icon = t.icon
              const hasCheck =
                (t.id === 'cover' && selected.cover && cover) ||
                (t.id === 'lyrics' && selected.lyrics && lyrics.trim())
              return (
                <button
                  key={t.id}
                  role="tab"
                  id={`editor-tab-${t.id}`}
                  aria-controls={`editor-panel-${t.id}`}
                  aria-selected={isActive}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors ${
                    isActive
                      ? 'bg-panel text-accent shadow-sm font-semibold'
                      : 'text-muted hover:bg-hover/50 hover:text-fg'
                  }`}
                >
                  <Icon size={15} />
                  <span>{t.label}</span>
                  {t.id === 'tags' && tagsSelectedCount > 0 && (
                    <span className="rounded-full bg-accent/20 px-1.5 py-0.2 text-[11px] font-bold text-accent leading-none">
                      {tagsSelectedCount}
                    </span>
                  )}
                  {hasCheck && <Check size={13} className="text-accent stroke-[2.5]" />}
                </button>
              )
            })}
          </div>
        )}

        {/* Mensajes de error o confirmación */}
        {error && (
          <div role="alert" className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3.5 text-[13px] text-red-400">
            <p className="font-medium">{error}</p>
            {(error.includes('drive.file') ||
              error.includes('solo lectura') ||
              error.includes('Picker') ||
              error.includes('revisión condicional') ||
              error.includes('isAppAuthorized') ||
              error.includes('canEdit') ||
              error.includes('canModifyContent')) && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="rounded-full bg-accent px-3.5 py-1 text-[11px] font-semibold text-accent-fg hover:opacity-90 inline-block disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void authorizeDrive()}
                >
                  {busy ? 'Abriendo autorización…' : 'Autorizar Google Drive (directo)'}
                </button>
                <button
                  type="button"
                  className="rounded-full border border-line bg-panel px-3.5 py-1 text-[11px] text-fg hover:bg-hover disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void authorizeDrive()}
                >
                  Abrir Google Picker
                </button>
                <button
                  type="button"
                  className="rounded-full border border-line bg-panel px-3.5 py-1 text-[11px] text-fg hover:bg-hover"
                  onClick={() => {
                    setTarget('local')
                    setError(null)
                  }}
                >
                  Cambiar a descarga local
                </button>
              </div>
            )}
          </div>
        )}
        {notice && (
          <div role="status" className="mb-4 rounded-xl border border-accent/30 bg-accent/10 p-3 text-[13px] flex flex-wrap items-center justify-between gap-3">
            <p className="text-accent font-medium">{notice}</p>
            {isDriveTrack && target === 'local' && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  className="rounded-full bg-accent px-3.5 py-1 text-[11px] font-semibold text-accent-fg hover:opacity-90 disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void authorizeDrive()}
                >
                  {busy ? 'Abriendo autorización…' : 'Autorizar esta canción'}
                </button>
                <button
                  type="button"
                  className="rounded-full border border-accent/40 bg-accent/15 px-3 py-1 text-[11px] font-medium text-accent hover:bg-accent/25 disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void authorizeDrive()}
                >
                  Usar Google Picker
                </button>
              </div>
            )}
          </div>
        )}

        {preview ? (
          /* Vista de revisión de cambios con contención y scroll en letras */
          <div className="grid gap-5 text-[13px]">
            <p className="text-muted">
              Solo se modificarán los elementos marcados. Los demás metadatos del archivo se mantendrán intactos.{' '}
              {target === 'drive'
                ? 'Se actualizará el mismo archivo en Google Drive.'
                : isDriveTrack
                  ? 'Se descargará una copia con los cambios aplicados directamente desde Google Drive.'
                  : `Se descargará una copia editada de «${localFile?.name}».`}
            </p>
            <dl className="grid gap-3 sm:grid-cols-2">
              {Object.entries(preview.changes).map(([key, value]) => (
                <div key={key} className={`rounded-xl border border-line p-3.5 bg-hover/20 ${key === 'lyrics' ? 'sm:col-span-2' : ''}`}>
                  <dt className="font-semibold text-fg flex items-center gap-1.5">
                    {key === 'lyrics' ? <Mic2 size={14} className="text-accent" /> : <Tags size={14} className="text-accent" />}
                    <span>{labels[key as Tag] ?? 'Letras'}</span>
                  </dt>
                  {key === 'lyrics' ? (
                    <div className="mt-2">
                      <p className="text-[12px] text-muted mb-2">
                        Se reemplazan las letras incrustadas de esta canción; el audio no se convierte.
                      </p>
                      <div className="max-h-56 overflow-y-auto nz-scroll rounded-lg border border-line bg-hover/50 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted select-text">
                        {value.after}
                      </div>
                    </div>
                  ) : (
                    <dd className="mt-1.5 whitespace-pre-wrap break-words text-muted">
                      <span>{String(value.before ?? 'Sin valor')} → </span>
                      <span className="text-fg font-medium">{value.after}</span>
                    </dd>
                  )}
                </div>
              ))}
            </dl>
            {preview.cover && cover && (
              <div className="flex items-center gap-3 rounded-xl border border-line p-3 bg-hover/20">
                <img src={cover.url} alt="Nueva portada seleccionada" className="size-20 rounded-lg object-cover shadow-md" />
                <div>
                  <p className="font-semibold text-fg flex items-center gap-1.5">
                    <ImageIcon size={14} className="text-accent" />
                    <span>Portada frontal</span>
                  </p>
                  <p className="text-[12px] text-muted mt-0.5">Se incrustará esta imagen conservando cualquier portada posterior existente.</p>
                </div>
              </div>
            )}
            {preview.lines.length > 0 && <LyricsPreview lines={preview.lines} trackId={track.id} />}
            <div className="flex flex-wrap justify-between items-center gap-2 pt-3 border-t border-line">
              {isDriveTrack && target === 'local' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    className="rounded-full bg-accent px-3.5 py-1.5 text-[12px] font-semibold text-accent-fg hover:opacity-90 disabled:opacity-50 shadow-sm"
                    onClick={() => void authorizeDrive()}
                  >
                    {busy ? 'Abriendo autorización…' : 'Autorizar esta canción'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="rounded-full bg-accent/15 border border-accent/40 px-3 py-1.5 text-[12px] font-medium text-accent hover:bg-accent/25 disabled:opacity-50"
                    onClick={() => void authorizeDrive()}
                  >
                    Usar Google Picker
                  </button>
                </div>
              ) : <div />}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  className={button}
                  onClick={() => {
                    if (token.current) void discardPreview(token.current).catch(() => {})
                    token.current = null
                    setPreview(null)
                  }}
                >
                  Volver a editar
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="nz-btn-primary px-5 py-2 disabled:opacity-50"
                  onClick={() => void save()}
                >
                  {busy ? 'Guardando…' : target === 'drive' ? 'Confirmar y guardar en Drive' : 'Confirmar y descargar'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <fieldset disabled={busy} className="grid gap-5 text-[13px]">
            {/* PESTAÑA 1: ETIQUETAS */}
            <div
              role="tabpanel"
              id="editor-panel-tags"
              aria-labelledby="editor-tab-tags"
              className={tab === 'tags' ? 'grid gap-5' : 'hidden'}
            >
              {/* Búsqueda en MusicBrainz */}
              <div className="rounded-xl border border-line bg-chip/30 p-4 grid gap-3">
                <label className="grid gap-1.5">
                  <span className="font-medium text-fg flex items-center gap-1.5">
                    <Search size={14} className="text-accent" />
                    <span>Buscar metadatos en MusicBrainz</span>
                  </span>
                  <div className="flex gap-2">
                    <input
                      className={field}
                      value={query}
                      maxLength={200}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Título o artista para buscar en MusicBrainz..."
                    />
                    <button
                      type="button"
                      className={`${button} shrink-0 bg-hover hover:bg-hover/80`}
                      onClick={() => void run(async () => setCandidates(await searchTags(query)))}
                    >
                      Buscar en MusicBrainz
                    </button>
                  </div>
                </label>

                {candidates && (
                  <div className="grid max-h-60 gap-2.5 overflow-y-auto nz-scroll" aria-label="Coincidencias de MusicBrainz">
                    {!candidates.length && (
                      <p className="text-muted text-[12px]">No se encontraron coincidencias. Prueba con otro título o artista.</p>
                    )}
                    {candidates.map((c, i) => (
                      <div key={i} className="flex flex-col gap-2 rounded-lg border border-line p-3 bg-panel">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-fg">{c.title} · {c.artist}</p>
                            <p className="text-[12px] text-muted">{c.album} · {c.year} {c.genre && `· ${c.genre}`}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              className="rounded-full bg-accent px-3 py-1 text-[11px] font-medium text-accent-fg hover:opacity-90"
                              onClick={() => {
                                setDraft({ title: c.title, artist: c.artist, album: c.album, genre: c.genre ?? '', year: c.year ?? '' })
                                setSelected((s) => ({ ...s, title: true, artist: true, album: true, year: !!c.year, genre: !!c.genre }))
                              }}
                            >
                              Usar todo
                            </button>
                            {c.release_id && (
                              <button
                                type="button"
                                className={button}
                                onClick={() =>
                                  void run(async () => {
                                    setCovers(await searchCovers(c.release_id!))
                                    setTab('cover')
                                  })
                                }
                              >
                                Ver portadas
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-muted">
                          <span>Aplicar solo:</span>
                          <button
                            type="button"
                            className="rounded-md border border-line px-2 py-0.5 hover:bg-hover hover:text-fg"
                            onClick={() => applyField('title', c.title)}
                          >
                            Título
                          </button>
                          <button
                            type="button"
                            className="rounded-md border border-line px-2 py-0.5 hover:bg-hover hover:text-fg"
                            onClick={() => applyField('artist', c.artist)}
                          >
                            Artista
                          </button>
                          <button
                            type="button"
                            className="rounded-md border border-line px-2 py-0.5 hover:bg-hover hover:text-fg"
                            onClick={() => applyField('album', c.album)}
                          >
                            Álbum
                          </button>
                          {c.year && (
                            <button
                              type="button"
                              className="rounded-md border border-line px-2 py-0.5 hover:bg-hover hover:text-fg"
                              onClick={() => applyField('year', c.year)}
                            >
                              Año
                            </button>
                          )}
                          {c.genre && (
                            <button
                              type="button"
                              className="rounded-md border border-line px-2 py-0.5 hover:bg-hover hover:text-fg"
                              onClick={() => applyField('genre', c.genre)}
                            >
                              Género
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Formulario de etiquetas individuales */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {tags.map((key) => {
                  const originalVal = key === 'year' ? (track.year?.toString() ?? '') : (track[key] ?? '')
                  const isDifferent = draft[key] !== originalVal
                  return (
                    <div key={key} className={key === 'title' ? 'sm:col-span-2 lg:col-span-3' : ''}>
                      <div className="mb-1.5 flex items-center justify-between">
                        <label className="flex items-center gap-2 font-medium cursor-pointer text-fg">
                          <input
                            type="checkbox"
                            checked={!!selected[key]}
                            onChange={(e) => setSelected({ ...selected, [key]: e.target.checked })}
                          />
                          Modificar {labels[key].toLowerCase()}
                        </label>
                        {isDifferent && !selected[key] && (
                          <button
                            type="button"
                            className="text-[11px] text-accent underline hover:opacity-80"
                            onClick={() => setSelected((s) => ({ ...s, [key]: true }))}
                          >
                            Marcar para guardar
                          </button>
                        )}
                      </div>
                      <input
                        aria-label={labels[key]}
                        className={field}
                        value={draft[key]}
                        maxLength={key === 'year' ? 4 : 300}
                        inputMode={key === 'year' ? 'numeric' : 'text'}
                        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                      />
                    </div>
                  )
                })}
              </div>
            </div>

            {/* PESTAÑA 2: PORTADA */}
            <div
              role="tabpanel"
              id="editor-panel-cover"
              aria-labelledby="editor-tab-cover"
              className={tab === 'cover' ? 'grid gap-4' : 'hidden'}
            >
              <div className="flex items-center justify-between border-b border-line pb-3">
                <label className="flex items-center gap-2 font-medium cursor-pointer text-fg">
                  <input
                    type="checkbox"
                    checked={!!selected.cover}
                    onChange={(e) => setSelected({ ...selected, cover: e.target.checked })}
                  />
                  Modificar portada
                </label>
                {selected.cover && cover && (
                  <button
                    type="button"
                    className="text-[11px] text-muted hover:text-fg underline"
                    onClick={() => {
                      setCover(null)
                      setSelected((s) => ({ ...s, cover: false }))
                    }}
                  >
                    Desmarcar portada
                  </button>
                )}
              </div>

              <p className="text-[12px] text-muted">
                Busca una carátula frontal en Cover Art Archive. Puedes buscar por ID de lanzamiento de MusicBrainz o usar las coincidencias de la pestaña Etiquetas. Al pulsar en una imagen, quedará seleccionada para incrustar.
              </p>

              {/* Buscador directo de portadas */}
              <div className="flex gap-2">
                <input
                  className={field}
                  value={coverSearchQuery}
                  onChange={(e) => setCoverSearchQuery(e.target.value)}
                  placeholder="ID de lanzamiento de MusicBrainz (UUID)..."
                />
                <button
                  type="button"
                  className={`${button} shrink-0`}
                  disabled={!coverSearchQuery.trim()}
                  onClick={() => void run(async () => setCovers(await searchCovers(coverSearchQuery.trim())))}
                >
                  Buscar portadas
                </button>
              </div>

              {/* Previsualización de portada seleccionada */}
              {cover && (
                <div className="flex items-center gap-4 rounded-xl border border-accent/40 bg-accent/5 p-3">
                  <img src={cover.url} alt="Portada seleccionada" className="size-24 rounded-lg object-cover shadow-md" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-fg">Portada seleccionada: {cover.label}</p>
                    <p className="text-[12px] text-muted mt-0.5">Se incrustará en el archivo de audio reemplazando la frontal actual.</p>
                    <button
                      type="button"
                      className="mt-2 text-[11px] text-red-400 hover:underline"
                      onClick={() => {
                        setCover(null)
                        setSelected((s) => ({ ...s, cover: false }))
                      }}
                    >
                      Quitar selección
                    </button>
                  </div>
                </div>
              )}

              {covers && !covers.length && (
                <p className="text-muted text-[12px]">No hay portadas disponibles para este lanzamiento.</p>
              )}

              {/* Galería de carátulas disponibles */}
              {covers && covers.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 pt-2">
                  {covers.map((c) => {
                    const isChosen = cover?.image_id === c.image_id
                    return (
                      <button
                        key={c.image_id}
                        type="button"
                        aria-pressed={isChosen}
                        className={`flex flex-col items-center gap-1.5 rounded-xl border p-2 transition-all ${
                          isChosen
                            ? 'border-accent bg-accent/10 ring-2 ring-accent'
                            : 'border-line hover:border-line-hover hover:bg-hover/40'
                        }`}
                        onClick={() => {
                          setCover(c)
                          setSelected((prev) => ({ ...prev, cover: true }))
                        }}
                      >
                        <img src={c.url} loading="lazy" alt={c.label} className="size-28 rounded-lg object-cover" />
                        <span className="text-[11px] max-w-[110px] truncate font-medium text-fg">{c.label}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {/* PESTAÑA 3: LETRAS */}
            <div
              role="tabpanel"
              id="editor-panel-lyrics"
              aria-labelledby="editor-tab-lyrics"
              className={tab === 'lyrics' ? 'grid gap-4' : 'hidden'}
            >
              <div className="flex items-center justify-between border-b border-line pb-3">
                <label className="flex items-center gap-2 font-medium cursor-pointer text-fg">
                  <input
                    type="checkbox"
                    checked={!!selected.lyrics}
                    onChange={(e) => setSelected({ ...selected, lyrics: e.target.checked })}
                  />
                  Modificar letras
                </label>
                {selected.lyrics && (
                  <button
                    type="button"
                    className="text-[11px] text-muted hover:text-fg underline"
                    onClick={() => setSelected((s) => ({ ...s, lyrics: false }))}
                  >
                    No modificar letras
                  </button>
                )}
              </div>

              <p className="text-[12px] text-muted">
                Búsqueda modular en proveedores compatibles (LyricsPlus, lrc.red, Unison y LRCLIB) priorizando sincronización por palabra/sílaba. También puedes importar archivos locales TXT o LRC.
              </p>

              {/* Acciones de búsqueda modular de letras */}
              <div className="grid gap-2 rounded-xl border border-line bg-panel/40 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-44 flex-1">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" size={14} />
                    <input
                      type="text"
                      className="w-full rounded-lg border border-line bg-hover pl-8 pr-2.5 py-1.5 text-[12px] text-fg outline-none focus:border-accent"
                      placeholder="Título y artista a buscar…"
                      value={lyricsQuery}
                      onChange={(e) => setLyricsQuery(e.target.value)}
                    />
                  </div>
                  <select
                    className="rounded-lg border border-line bg-hover px-2.5 py-1.5 text-[12px] text-fg outline-none focus:border-accent"
                    value={lyricsProvider}
                    onChange={(e) => setLyricsProvider(e.target.value)}
                    aria-label="Filtrar por proveedor"
                  >
                    <option value="all">Todos los proveedores</option>
                    <option value="LyricsPlus">LyricsPlus (palabra / sílaba)</option>
                    <option value="lrc.red">lrc.red (ISRC / TTML)</option>
                    <option value="Unison">Unison (Better Lyrics / TTML)</option>
                    <option value="LRCLIB">LRCLIB (por línea)</option>
                  </select>
                  <button
                    type="button"
                    className={`${button} bg-accent text-accent-fg font-medium`}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        setSelectedLyricIndex(null)
                        const results = await searchLyricsModular({
                          q: lyricsQuery,
                          title: draft.title,
                          artist: draft.artist,
                          album: draft.album,
                          duration: (track.duration_ms ?? 0) / 1000,
                          provider: lyricsProvider === 'all' ? undefined : lyricsProvider,
                        })
                        setLyricCandidates(results)
                        if (results.length > 0) {
                          setNotice(`Se encontraron ${results.length} versiones de letras ordenadas por calidad.`)
                        } else {
                          setNotice('No se encontraron letras en los proveedores consultados.')
                        }
                      })
                    }
                  >
                    Buscar letras
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const data = await api<LyricsResponse>(`/api/tracks/${track.id}/lyrics`)
                        chooseLyrics(data.content ?? '')
                        if (data.content) {
                          setNotice('Letras guardadas cargadas y seleccionadas para edición.')
                        } else {
                          setNotice('No hay letras guardadas para esta canción.')
                        }
                      })
                    }
                  >
                    Cargar guardadas
                  </button>
                </div>
              </div>

              {/* Coincidencias de letras encontradas con información de proveedor y sincronización */}
              {lyricCandidates && (
                <div className="grid max-h-56 gap-2 overflow-y-auto nz-scroll" aria-label="Coincidencias de letras">
                  {!lyricCandidates.length && <p className="text-muted text-[12px] p-2">No se encontraron letras para esta canción.</p>}
                  {lyricCandidates.map((c, i) => {
                    const timing = c.sync_type || detectLyricsTiming(c.content)
                    const trackDur = (track.duration_ms ?? 0) / 1000
                    const durDiff = c.duration > 0 && trackDur > 0 ? Math.round(c.duration - trackDur) : null
                    const isSelected = selectedLyricIndex === i

                    const providerColors: Record<string, string> = {
                      LyricsPlus: 'border-purple-500/30 bg-purple-500/10 text-purple-300',
                      'lrc.red': 'border-rose-500/30 bg-rose-500/10 text-rose-300',
                      Unison: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
                      LRCLIB: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
                    }

                    const syncBadge = {
                      word: { label: '✨ Palabra por palabra', style: 'border-accent/40 bg-accent/15 text-accent' },
                      mixed: { label: 'Por palabra · parcial', style: 'border-accent/30 bg-accent/10 text-accent' },
                      line: { label: '⏱️ Por línea', style: 'border-sky-500/30 bg-sky-500/10 text-sky-300' },
                      plain: { label: '📄 Texto sin sincronizar', style: 'border-line bg-muted/10 text-muted' },
                    }[timing] ?? { label: 'Sincronizada', style: 'border-line text-muted' }

                    return (
                      <button
                        key={i}
                        type="button"
                        className={`text-left rounded-xl border p-2.5 transition flex flex-col gap-1.5 ${
                          isSelected ? 'border-accent bg-accent/10 shadow-sm' : 'border-line bg-panel hover:bg-hover'
                        }`}
                        onClick={() => {
                          chooseLyrics(c.content, i)
                          setNotice(`Letra seleccionada desde ${c.source} (${syncBadge.label}).`)
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${providerColors[c.source] ?? 'border-line text-muted'}`}>
                              {c.source}
                            </span>
                            <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${syncBadge.style}`}>
                              {syncBadge.label}
                            </span>
                            {c.isrc && (
                              <span className="inline-flex items-center rounded-md border border-line bg-hover px-1.5 py-0.5 text-[10px] font-mono text-muted">
                                {c.isrc}
                              </span>
                            )}
                          </div>
                          {c.match_score != null && (
                            <span className="text-[11px] font-medium text-muted">
                              {c.match_score}% coincidencia
                            </span>
                          )}
                        </div>

                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-medium text-[13px] text-fg truncate">
                            {c.title} <span className="font-normal text-muted">· {c.artist}</span>
                          </span>
                          <span className="text-[11px] text-muted shrink-0">
                            {c.duration > 0 ? `${Math.floor(c.duration / 60)}:${String(Math.round(c.duration % 60)).padStart(2, '0')}` : ''}
                            {durDiff !== null && (
                              durDiff === 0 ? ' (mismo tiempo)' : durDiff > 0 ? ` (+${durDiff}s)` : ` (${durDiff}s)`
                            )}
                          </span>
                        </div>

                        {c.album && (
                          <span className="text-[11px] text-muted truncate">
                            Álbum: {c.album}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}

              {/* Editor interactivo de letras */}
              <LyricsEditor
                key={lyricsKey}
                content={lyrics}
                synced={detectLyricsTiming(lyrics) !== 'plain'}
                busy={busy}
                error={null}
                onDraftChange={(val) => {
                  setLyrics(val)
                  setLines([])
                  if (val.trim()) setSelected((prev) => ({ ...prev, lyrics: true }))
                }}
                hint="Edita las marcas de tiempo o importa un LRC. Se incluirá en la revisión si «Modificar letras» está marcado."
                saveLabel="Validar y previsualizar"
                onCancel={() => {
                  chooseLyrics('')
                  setSelected((s) => ({ ...s, lyrics: false }))
                }}
                onSave={async (body) => {
                  setLyrics(body.content)
                  setSelected((prev) => ({ ...prev, lyrics: true }))
                  let p
                  try {
                    p = await previewLyrics(body.content)
                  } catch (e) {
                    setError(e instanceof Error ? e.message : 'Letras no válidas')
                    throw e
                  }
                  setLines(p.lines)
                  setNotice('Borrador de letras validado y marcado para guardar.')
                }}
              />

              {lines.length > 0 && <LyricsPreview lines={lines} trackId={track.id} />}
            </div>

            {/* Selección de archivo local (solo si es pista no Drive y destino local) */}
            {target === 'local' && !isDriveTrack && (
              <label className="grid gap-2 border-t border-line pt-4">
                <span>Archivo local MP3/FLAC (máximo 256 MiB)</span>
                <input
                  type="file"
                  accept=".mp3,.flac"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f && (!/\.(mp3|flac)$/i.test(f.name) || f.size > 256 * 1024 * 1024)) {
                      setError('Elige un MP3/FLAC de hasta 256 MiB.')
                      setLocalFile(null)
                    } else setLocalFile(f ?? null)
                  }}
                />
              </label>
            )}

            {/* Barra de resumen de modificaciones y acciones */}
            <div className="border-t border-line pt-4 flex flex-wrap items-center justify-between gap-3">
              {/* Resumen de modificaciones seleccionadas */}
              <div className="flex flex-wrap items-center gap-2 text-[12px] min-w-0">
                <span className="text-muted font-medium">Modificar:</span>
                {selectedCount === 0 ? (
                  <span className="text-muted/70 italic">Ningún cambio marcado</span>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {tags
                      .filter((k) => selected[k])
                      .map((k) => (
                        <span key={k} className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2.5 py-0.5 font-medium text-accent">
                          <Tags size={12} />
                          <span>{labels[k]}</span>
                        </span>
                      ))}
                    {selected.cover && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2.5 py-0.5 font-medium text-accent">
                        <ImageIcon size={12} />
                        <span>Portada</span>
                      </span>
                    )}
                    {selected.lyrics && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2.5 py-0.5 font-medium text-accent">
                        <Mic2 size={12} />
                        <span>Letras</span>
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelected({})}
                      className="text-[11px] text-muted underline hover:text-fg ml-1"
                    >
                      Deseleccionar todo
                    </button>
                  </div>
                )}
              </div>

              {/* Selector de destino y botones de acción */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="text-muted">Destino:</span>
                  <select
                    className="rounded-lg border border-line bg-hover px-2.5 py-1.5 text-[12px] text-fg focus-visible:outline-accent"
                    value={target}
                    onChange={(e) => setTarget(e.target.value as 'drive' | 'local')}
                  >
                    <option value="drive">
                      Guardar en Google Drive
                    </option>
                    <option value="local">
                      Descargar copia editada
                    </option>
                  </select>
                </div>

                <button type="button" className={button} onClick={close}>
                  Cancelar
                </button>
                <button
                  type="button"
                  className="nz-btn-primary px-5 py-2 text-[12px] font-medium disabled:opacity-50"
                  disabled={selectedCount === 0 || busy}
                  onClick={() => void review()}
                >
                  {busy ? 'Preparando…' : 'Revisar cambios'}
                </button>
              </div>
            </div>
          </fieldset>
        )}
      </DialogContent>
    </Dialog>
  )
}
