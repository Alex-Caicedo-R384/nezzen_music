export const COLUMN_LABELS: Record<string, string> = {
  select: 'Selección',
  artwork: 'Portada',
  title: 'Título',
  artist: 'Artista',
  album: 'Álbum',
  duration_ms: 'Duración',
  genre: 'Género',
  year: 'Año',
  modified_utc: 'Modificado',
  added_utc: 'Incorporado',
  extension: 'Formato',
  size_bytes: 'Tamaño',
  availability: 'Estado',
  track_number: 'N.º',
  bitrate_kbps: 'Bitrate',
  sample_rate_hz: 'Frecuencia',
}

/** Columnas fijas: no se ocultan ni se reordenan. */
export const PINNED = new Set(['select', 'artwork', 'title'])
