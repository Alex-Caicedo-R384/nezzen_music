import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Heart, ListMusic, Music2, Play, Upload, X } from 'lucide-react'
import { artworkUrl, applyCollectionImport, deletePlaylist, fetchFavorites, fetchMostPlayed, fetchPlaylist, fetchPlaylists, previewCollectionImport, setTrackFavorite, type CollectionImportPayload, type CollectionImportTrack } from '../../lib/api'
import type { ViewId } from './views'
import { formatCount } from '../../lib/format'
import { playTracks } from '../player/actions'

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  text = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted && c === '"' && text[i + 1] === '"') { cell += '"'; i++; continue }
    if (c === '"') { quoted = !quoted; continue }
    if (!quoted && c === ',') { row.push(cell); cell = ''; continue }
    if (!quoted && (c === '\n' || c === '\r')) {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''; continue
    }
    cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  const [head = [], ...data] = rows
  return data.filter((r) => r.some(Boolean)).map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])))
}

async function readMusicoletFiles(files: FileList | null): Promise<CollectionImportPayload> {
  const payload: CollectionImportPayload = { playlists: [], favorites: [], stats: [] }
  for (const file of Array.from(files ?? [])) {
    const rows = parseCsv(await file.text())
    if (rows[0]?.lista !== undefined) {
      const groups = new Map<string, CollectionImportTrack[]>()
      for (const row of rows) {
        const song = { title: row.titulo, artist: row.artista, album: row.album, position: Number(row.posicion) - 1 }
        if (row.lista.toLocaleLowerCase() === 'favoritos') payload.favorites.push(song)
        else groups.set(row.lista, [...(groups.get(row.lista) ?? []), song])
      }
      payload.playlists.push(...[...groups].map(([name, tracks]) => ({ name, tracks })))
    } else if (rows[0]?.COL_NUM_PLAYED !== undefined) {
      payload.stats = rows.filter((r) => Number(r.COL_NUM_PLAYED) > 0).map((r) => {
        const ms = Number(r.COL_LAST_PLAYED)
        return { title: r.COL_TITLE, artist: r.COL_ARTIST, album: r.COL_ALBUM, play_count: Number(r.COL_NUM_PLAYED), last_played_utc: Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null }
      })
    }
  }
  return payload
}

export function CollectionsView({ view }: { view: ViewId }) {
  const qc = useQueryClient()
  const favorites = useQuery({ queryKey: ['collections', 'favorites'], queryFn: ({ signal }) => fetchFavorites(signal), enabled: view === 'favorites' })
  const playlists = useQuery({ queryKey: ['collections', 'playlists'], queryFn: ({ signal }) => fetchPlaylists(signal), enabled: view === 'playlists' })
  const mostPlayed = useQuery({ queryKey: ['collections', 'most-played'], queryFn: ({ signal }) => fetchMostPlayed(signal), enabled: view === 'recent' })
  const [playlistId, setPlaylistId] = useState<string | null>(null)
  const detail = useQuery({ queryKey: ['collections', 'playlist', playlistId], queryFn: ({ signal }) => fetchPlaylist(playlistId!, signal), enabled: !!playlistId })
  const [payload, setPayload] = useState<CollectionImportPayload | null>(null)
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewCollectionImport>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [importResult, setImportResult] = useState<string | null>(null)
  const previewMutation = useMutation({ mutationFn: previewCollectionImport, onSuccess: setPreview, onError: (e: Error) => setError(e.message) })
  const applyMutation = useMutation({ mutationFn: applyCollectionImport, onSuccess: async (result) => { await qc.invalidateQueries({ queryKey: ['collections'] }); setPreview(null); setPayload(null); setImportResult(`Importado: ${result.favorites_added} favoritos, ${result.playlists_added} listas y ${result.tracks_updated} estadísticas. ${result.unmatched} canciones quedaron sin asociar.`) }, onError: (e: Error) => setError(e.message) })
  const favoriteMutation = useMutation({ mutationFn: ({ id, favorite }: { id: string; favorite: boolean }) => setTrackFavorite(id, favorite), onSuccess: () => qc.invalidateQueries({ queryKey: ['collections', 'favorites'] }) })
  const removePlaylist = useMutation({ mutationFn: deletePlaylist, onSuccess: () => qc.invalidateQueries({ queryKey: ['collections', 'playlists'] }) })
  const title = view === 'favorites' ? 'Favoritos' : view === 'playlists' ? detail.data?.name ?? 'Listas de reproducción' : 'Más escuchadas'
  const rows = useMemo(() => view === 'favorites' ? (favorites.data?.items ?? []).map((track) => ({ track, play_count: null as number | null })) : view === 'recent' ? (mostPlayed.data?.items ?? []).map((x) => ({ track: x.track, play_count: x.play_count })) : (detail.data?.items ?? []).map((track) => ({ track, play_count: null as number | null })), [view, favorites.data, mostPlayed.data, detail.data])

  return <section className="flex h-full min-h-0 flex-col p-5 sm:p-7" aria-label={title}>
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        {playlistId && <button onClick={() => setPlaylistId(null)} className="mb-2 flex items-center gap-1 text-xs text-muted hover:text-fg"><ArrowLeft size={14}/> Todas las listas</button>}
        <p className="nz-eyebrow">Colecciones personales</p><h1 className="nz-lib-title">{title}</h1>
        <p className="mt-1 text-xs text-muted">{view === 'favorites' ? formatCount(rows.length, 'favorito', 'favoritos') : view === 'playlists' && !playlistId ? formatCount(playlists.data?.length ?? 0, 'lista', 'listas') : view === 'recent' ? 'Ordenadas por reproducciones registradas' : formatCount(rows.length, 'canción', 'canciones')}</p>
      </div>
      {view === 'playlists' && playlistId && detail.data && <button className="nz-btn-primary flex items-center gap-2" disabled={!detail.data.items.length} onClick={() => playTracks('now', detail.data!.items)}><Play size={14}/> Reproducir lista</button>}
      <label className="nz-btn-secondary flex cursor-pointer items-center gap-2"><Upload size={15}/> Importar Musicolet<input type="file" accept=".csv,text/csv" multiple className="sr-only" onChange={async (e) => { try { setError(null); setImportResult(null); const p = await readMusicoletFiles(e.target.files); if (!p.playlists.length && !p.favorites.length && !p.stats.length) throw new Error('Elige listas_y_favoritos.csv o estadisticas_reproduccion.csv.'); setPayload(p); setPreview(null); previewMutation.mutate(p) } catch (err) { setError(err instanceof Error ? err.message : 'No pude leer el CSV') } }} /></label>
    </header>
    {error && <div role="alert" className="mb-3 flex items-center justify-between rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm">{error}<button aria-label="Cerrar" onClick={() => setError(null)}><X size={15}/></button></div>}
    {importResult && <div role="status" className="mb-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm">{importResult}</div>}
    {preview && payload && <div className="mb-4 rounded-2xl border border-line bg-panel p-4">
      <p className="font-medium">Vista previa de Musicolet</p><p className="mt-1 text-sm text-muted">{preview.matched.toLocaleString('es')} canciones asociadas · {preview.ambiguous.toLocaleString('es')} ambiguas · {preview.not_found.toLocaleString('es')} no encontradas. Solo se aplicarán las coincidencias únicas.</p>
      {(preview.ambiguous > 0 || preview.not_found > 0) && <ul className="mt-2 max-h-24 overflow-auto text-xs text-muted">{preview.items.filter((item) => item.status !== 'matched').slice(0, 20).map((item, i) => <li key={`${item.kind}-${item.title}-${i}`}>{item.title} · {item.artist || 'artista desconocido'} — {item.status === 'ambiguous' ? 'coincidencia ambigua' : 'sin coincidencia'}{item.playlist ? ` (${item.playlist})` : ''}</li>)}</ul>}
      <div className="mt-3 flex gap-2"><button className="nz-btn-primary" disabled={applyMutation.isPending} onClick={() => applyMutation.mutate(payload)}>Confirmar importación</button><button className="nz-btn-secondary" onClick={() => { setPreview(null); setPayload(null) }}>Cancelar</button></div>
    </div>}
    {view === 'playlists' && !playlistId ? <div className="grid gap-2 overflow-auto">{playlists.data?.map((p) => <div key={p.id} className="flex items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3"><ListMusic size={18} className="text-accent"/><button className="min-w-0 flex-1 text-left" onClick={() => setPlaylistId(p.id)}><span className="block truncate font-medium">{p.name}</span><span className="text-xs text-muted">{formatCount(p.track_count, 'canción', 'canciones')}</span></button><button className="text-muted hover:text-red-400" aria-label={`Eliminar ${p.name}`} onClick={() => removePlaylist.mutate(p.id)}><X size={16}/></button></div>)}</div> : <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-line">
      {rows.map(({ track, play_count }, i) => <div key={track.id} className="flex items-center gap-3 border-b border-line/70 px-3 py-2 last:border-0 hover:bg-hover">
        <span className="w-7 text-right text-xs tabular-nums text-faint">{i + 1}</span>{track.artwork_hash ? <img src={artworkUrl(track, 'thumb') ?? ''} className="size-10 rounded-lg object-cover" alt=""/> : <span className="grid size-10 place-items-center rounded-lg bg-chip"><Music2 size={17}/></span>}
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{track.title}</p><p className="truncate text-xs text-muted">{track.artist || 'Artista desconocido'}{track.album ? ` · ${track.album}` : ''}</p></div>
        {play_count != null && <span className="text-xs tabular-nums text-muted">{play_count.toLocaleString('es')} reproducciones</span>}
        <button className="grid size-8 place-items-center rounded-full text-muted hover:bg-hover hover:text-fg" aria-label={`Reproducir ${track.title}`} onClick={() => playTracks('now', [track])}><Play size={14}/></button>
        {view === 'favorites' && <button className="text-red-400" aria-label={`Quitar ${track.title} de favoritos`} onClick={() => favoriteMutation.mutate({ id: track.id, favorite: false })}><Heart size={17} fill="currentColor"/></button>}
      </div>)}
      {rows.length === 0 && <div className="p-8 text-center text-sm text-muted">{view === 'recent' ? 'Importa tus estadísticas de Musicolet para ver las más escuchadas.' : view === 'playlists' ? 'Importa el CSV de listas de Musicolet para empezar.' : 'No hay favoritos todavía. Puedes importarlos desde Musicolet.'}</div>}
    </div>}
  </section>
}
