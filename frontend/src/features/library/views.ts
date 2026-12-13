import { Clock, CopyCheck, Disc3, FolderTree, Heart, ListMusic, Mic2, Music2, Tags, type LucideIcon } from 'lucide-react'

export type ViewId = 'songs' | 'albums' | 'artists' | 'genres' | 'duplicates' | 'folders' | 'favorites' | 'playlists' | 'recent'

export interface ViewDef {
  id: ViewId
  label: string
  icon: LucideIcon
  blurb: string
  arrivesIn: string
  ready?: boolean
}

export const VIEWS: ViewDef[] = [
  { id: 'songs', label: 'Todas las canciones', icon: Music2, blurb: 'Tu biblioteca completa en una tabla densa, ordenable y filtrable.', arrivesIn: 'Entrega B', ready: true },
  { id: 'albums', label: 'Álbumes', icon: Disc3, blurb: 'Cuadrícula de portadas agrupadas por álbum.', arrivesIn: 'Entrega E5', ready: true },
  { id: 'artists', label: 'Artistas', icon: Mic2, blurb: 'Explora tu música por artista.', arrivesIn: 'Entrega E5', ready: true },
  { id: 'genres', label: 'Géneros', icon: Tags, blurb: 'Agrupa por género a partir de las etiquetas.', arrivesIn: 'Entrega E5', ready: true },
  { id: 'duplicates', label: 'Posibles duplicados', icon: CopyCheck, blurb: 'Canciones repetidas o muy parecidas en tu biblioteca, para revisarlas.', arrivesIn: 'Entrega E6', ready: true },
  { id: 'folders', label: 'Carpetas', icon: FolderTree, blurb: 'Carpetas de Google Drive y su estado de sincronización.', arrivesIn: 'Entrega B', ready: true },
  { id: 'favorites', label: 'Favoritos', icon: Heart, blurb: 'Canciones que marcaste como favoritas.', arrivesIn: 'Disponible', ready: true },
  { id: 'playlists', label: 'Listas de reproducción', icon: ListMusic, blurb: 'Tus listas guardadas.', arrivesIn: 'Disponible', ready: true },
  { id: 'recent', label: 'Más escuchadas', icon: Clock, blurb: 'Canciones ordenadas por cantidad de reproducciones.', arrivesIn: 'Disponible', ready: true },
]
