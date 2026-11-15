import { fetchTrackIds, type GroupKind } from '../../lib/api'
import { formatCount } from '../../lib/format'
import type { AlbumGroup, ArtistGroup, GenreGroup } from '../../types/api'
import { usePlayerStore } from '../player/playerStore'
import { scopeToQuery, type LibraryScope } from './libraryStore'

type Item = AlbumGroup | ArtistGroup | GenreGroup

/** Identidad del grupo → ámbito de la vista de canciones (claves EXACTAS). */
export function scopeFor(kind: GroupKind, item: Item): LibraryScope {
  if (kind === 'albums') {
    const a = item as AlbumGroup
    return { kind: 'album', from: 'albums', title: a.album ?? 'Sin álbum', subtitle: a.album ? a.artist ?? 'Artista desconocido' : 'Canciones sin álbum identificado', covers: a.cover ? [a.cover] : [], album_key: a.album ?? '', album_artist_key: a.album ? a.artist ?? '' : undefined }
  }
  if (kind === 'artists') {
    const a = item as ArtistGroup
    return { kind: 'artist', from: 'artists', title: a.artist ?? 'Artista desconocido', subtitle: `${formatCount(a.albums, 'álbum', 'álbumes')}`, covers: a.covers, artist_key: a.artist ?? '' }
  }
  const g = item as GenreGroup
  return { kind: 'genre', from: 'genres', title: g.genre ?? 'Sin género', subtitle: formatCount(g.artists, 'artista', 'artistas'), covers: g.cover ? [g.cover] : [], genre_key: g.genre ?? '' }
}

/** Reproduce el grupo completo con la cola existente (mismo orden que al abrirlo). */
export async function playGroup(scope: LibraryScope) {
  const sort = scope.kind === 'album' ? 'album_order' : 'title'
  const { ids } = await fetchTrackIds({ sort, order: 'asc', ...scopeToQuery(scope) })
  if (ids.length) usePlayerStore.getState().playCollection(ids, ids[0], { kind: scope.kind === 'genre' ? 'filtered' : scope.kind, label: scope.title })
}

