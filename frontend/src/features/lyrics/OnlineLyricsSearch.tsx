import { useEffect, useState } from 'react'
import { Check, ChevronUp, Eye, Globe, Loader2, Music, Search, Sparkles, X } from 'lucide-react'
import { type LyricCandidate, previewLyrics, searchLyricsModular } from '../editor/api'
import type { LyricLine } from '../../types/api'
import { detectLyricsTiming } from './format'
import { fmtTime } from '../player/media'

interface OnlineLyricsSearchProps {
  trackTitle?: string
  trackArtist?: string | null
  trackAlbum?: string | null
  trackDuration?: number | null
  trackId: string
  onChooseLyric: (content: string, syncType?: 'word' | 'line' | 'plain') => Promise<void> | void
  onEditInManualEditor?: (content: string) => void
  onClose: () => void
  busy?: boolean
}

export function OnlineLyricsSearch({
  trackTitle = '',
  trackArtist = '',
  trackAlbum = '',
  trackDuration = 0,
  trackId: _trackId,
  onChooseLyric,
  onEditInManualEditor,
  onClose,
  busy = false,
}: OnlineLyricsSearchProps) {
  const [query, setQuery] = useState(`${trackTitle} ${trackArtist ?? ''}`.trim())
  const [provider, setProvider] = useState<string>('all')
  const [loading, setLoading] = useState(false)
  const [candidates, setCandidates] = useState<LyricCandidate[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [previewingIndex, setPreviewingIndex] = useState<number | null>(null)
  const [previewLines, setPreviewLines] = useState<LyricLine[]>([])
  const [previewLoading, setPreviewLoading] = useState(false)
  const [applyingIndex, setApplyingIndex] = useState<number | null>(null)

  const doSearch = async (overrideQuery?: string, overrideProvider?: string) => {
    const q = (overrideQuery ?? query).trim()
    const prov = overrideProvider ?? provider
    setLoading(true)
    setError(null)
    setPreviewingIndex(null)
    setPreviewLines([])
    try {
      const results = await searchLyricsModular({
        q,
        title: trackTitle || undefined,
        artist: trackArtist || undefined,
        album: trackAlbum || undefined,
        duration: trackDuration && trackDuration > 0 ? trackDuration : undefined,
        provider: prov === 'all' ? undefined : prov,
      })
      setCandidates(results)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron buscar letras en este momento.')
    } finally {
      setLoading(false)
    }
  }

  // Búsqueda inicial automática con los metadatos de la canción
  useEffect(() => {
    void doSearch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const togglePreview = async (candidate: LyricCandidate, index: number) => {
    if (previewingIndex === index) {
      setPreviewingIndex(null)
      setPreviewLines([])
      return
    }
    setPreviewingIndex(index)
    setPreviewLoading(true)
    try {
      const p = await previewLyrics(candidate.content)
      setPreviewLines(p.lines)
    } catch {
      setPreviewLines([])
    } finally {
      setPreviewLoading(false)
    }
  }

  const handleSelect = async (candidate: LyricCandidate, index: number) => {
    setApplyingIndex(index)
    try {
      await onChooseLyric(candidate.content, candidate.sync_type)
    } finally {
      setApplyingIndex(null)
    }
  }

  const providerColors: Record<string, string> = {
    LyricsPlus: 'border-purple-500/40 bg-purple-500/15 text-purple-300',
    'lrc.red': 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    Unison: 'border-blue-500/40 bg-blue-500/15 text-blue-300',
    LRCLIB: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  }

  const syncBadge = (type?: string) => {
    if (type === 'word') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
          <Sparkles size={11} /> Sincronizada por palabra
        </span>
      )
    }
    if (type === 'line') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-400">
          <Music size={11} /> Sincronizada por línea
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-line bg-hover px-2 py-0.5 text-[10px] text-muted">
        Texto sin tiempos
      </span>
    )
  }

  return (
    <div
      role="region"
      aria-label="Buscador de letras online"
      className="rounded-2xl border border-line bg-panel p-4 shadow-xl grid gap-4 transition-all"
    >
      <div className="flex items-center justify-between border-b border-line pb-3">
        <div className="flex items-center gap-2">
          <span className="rounded-lg bg-accent/15 p-1.5 text-accent" aria-hidden>
            <Globe size={18} />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-fg">Buscar letra en internet</h3>
            <p className="text-[11px] text-muted">
              Proveedores modulares (LyricsPlus, lrc.red, Unison, LRCLIB). Escoge una versión para guardarla.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full p-1 text-muted hover:bg-hover hover:text-fg"
          aria-label="Cerrar buscador de letras"
        >
          <X size={16} />
        </button>
      </div>

      {/* Barra de búsqueda y selector de proveedor */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void doSearch()
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <div className="relative min-w-44 flex-1">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" size={14} />
          <input
            type="text"
            className="w-full rounded-lg border border-line bg-hover pl-8 pr-2.5 py-1.5 text-[12px] text-fg outline-none focus:border-accent"
            placeholder="Título y artista a buscar…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className="rounded-lg border border-line bg-hover px-2.5 py-1.5 text-[12px] text-fg outline-none focus:border-accent"
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value)
            void doSearch(query, e.target.value)
          }}
          aria-label="Filtrar por proveedor"
        >
          <option value="all">Todos los proveedores</option>
          <option value="LyricsPlus">LyricsPlus (palabra / sílaba)</option>
          <option value="lrc.red">lrc.red (ISRC / TTML)</option>
          <option value="Unison">Unison (Better Lyrics / TTML)</option>
          <option value="LRCLIB">LRCLIB (por línea)</option>
        </select>
        <button
          type="submit"
          disabled={loading || busy}
          className="rounded-full bg-accent px-4 py-1.5 text-[12px] font-semibold text-accent-fg hover:opacity-90 disabled:opacity-50 flex items-center gap-1.5 shadow-sm"
        >
          {loading ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
          <span>Buscar</span>
        </button>
      </form>

      {error && (
        <p role="alert" className="text-[12px] text-red-400">
          {error}
        </p>
      )}

      {/* Lista de candidatos encontrados */}
      <div className="grid max-h-72 gap-2.5 overflow-y-auto nz-scroll pr-1" aria-label="Resultados de letras">
        {loading && (
          <div className="flex flex-col items-center justify-center py-8 gap-2 text-muted text-[12px]">
            <Loader2 size={24} className="animate-spin text-accent" />
            <p>Consultando proveedores de letras en paralelo…</p>
          </div>
        )}

        {!loading && candidates && candidates.length === 0 && (
          <div className="py-8 text-center text-[12px] text-muted">
            <p className="font-medium text-fg">No se encontraron letras con esa búsqueda.</p>
            <p className="mt-1">Prueba simplificando el título o buscando solo por el nombre del artista.</p>
          </div>
        )}

        {!loading &&
          candidates &&
          candidates.map((c, i) => {
            const timing = c.sync_type || detectLyricsTiming(c.content)
            const durDiff = c.duration > 0 && trackDuration != null && trackDuration > 0 ? Math.round(c.duration - trackDuration) : null
            const isPreviewing = previewingIndex === i
            const isApplying = applyingIndex === i

            return (
              <div
                key={`${c.source}:${c.title}:${i}`}
                className="rounded-xl border border-line bg-panel/70 p-3 hover:border-line-hover transition-all flex flex-col gap-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${
                        providerColors[c.source] ?? 'border-line bg-hover text-fg'
                      }`}
                    >
                      {c.source}
                    </span>
                    {syncBadge(timing)}
                    {typeof c.match_score === 'number' && (
                      <span className="text-[11px] font-medium text-muted">
                        {Math.round(c.match_score)}% coincidencia
                      </span>
                    )}
                    {durDiff !== null && (
                      <span className="text-[11px] text-muted">
                        ({fmtTime(c.duration)} {durDiff === 0 ? '· duración exacta' : `· ${durDiff > 0 ? `+${durDiff}` : durDiff}s`})
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void togglePreview(c, i)}
                      className="rounded-full border border-line px-2.5 py-1 text-[11px] text-muted hover:bg-hover hover:text-fg flex items-center gap-1"
                      aria-label="Previsualizar letra"
                    >
                      {isPreviewing ? <ChevronUp size={12} /> : <Eye size={12} />}
                      <span>{isPreviewing ? 'Ocultar' : 'Ver'}</span>
                    </button>
                    {onEditInManualEditor && (
                      <button
                        type="button"
                        onClick={() => onEditInManualEditor(c.content)}
                        className="rounded-full border border-line px-2.5 py-1 text-[11px] text-muted hover:bg-hover hover:text-fg"
                        aria-label="Editar texto antes de guardar"
                      >
                        Editar
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isApplying || busy}
                      onClick={() => void handleSelect(c, i)}
                      className="rounded-full bg-accent px-3 py-1 text-[11px] font-semibold text-accent-fg hover:opacity-90 disabled:opacity-50 flex items-center gap-1 shadow-sm"
                    >
                      {isApplying ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                      <span>Escoger esta letra</span>
                    </button>
                  </div>
                </div>

                <div className="text-[12px]">
                  <span className="font-semibold text-fg">{c.title}</span>
                  {c.artist && <span className="text-muted"> · {c.artist}</span>}
                  {c.album && <span className="text-muted text-[11px]"> ({c.album})</span>}
                </div>

                {/* Previsualización expandida de líneas */}
                {isPreviewing && (
                  <div className="mt-1 rounded-lg border border-line bg-hover/40 p-2.5 text-[11px] font-mono leading-relaxed max-h-40 overflow-y-auto nz-scroll">
                    {previewLoading ? (
                      <div className="flex items-center gap-2 text-muted py-2">
                        <Loader2 size={12} className="animate-spin text-accent" />
                        <span>Analizando tiempos de la letra…</span>
                      </div>
                    ) : previewLines.length > 0 ? (
                      <div className="space-y-1">
                        {previewLines.slice(0, 16).map((l, lineIdx) => (
                          <div key={lineIdx} className="flex gap-2">
                            <span className="text-accent/70 select-none">[{fmtTime(l.time_ms / 1000)}]</span>
                            <span className="text-fg">{l.text || '…'}</span>
                          </div>
                        ))}
                        {previewLines.length > 16 && (
                          <p className="text-muted text-[10px] pt-1 italic">
                            … y {previewLines.length - 16} líneas más.
                          </p>
                        )}
                      </div>
                    ) : (
                      <pre className="whitespace-pre-wrap font-sans text-muted">
                        {c.content.slice(0, 600)}
                        {c.content.length > 600 ? '…' : ''}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )
          })}
      </div>
    </div>
  )
}
