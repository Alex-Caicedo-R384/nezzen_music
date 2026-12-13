import type { LibraryFilters } from './libraryStore'

export function filtersToQuery(f: LibraryFilters) {
  const minutes = (v: string) => (v === '' || Number.isNaN(Number(v)) ? undefined : Math.round(Number(v) * 60))
  return {
    q: f.q.trim() || undefined,
    artist: f.artist.length ? f.artist : undefined,
    album: f.album.length ? f.album : undefined,
    genre: f.genre.length ? f.genre : undefined,
    format: f.formats.length ? f.formats : undefined,
    availability: f.availability.length ? f.availability : undefined,
    metadata: f.metadata.length ? f.metadata : undefined,
    lyrics: f.lyrics.length ? f.lyrics : undefined,
    modified_from: f.modifiedFrom ? new Date(`${f.modifiedFrom}T00:00:00`).toISOString() : undefined,
    modified_to: f.modifiedTo ? new Date(`${f.modifiedTo}T23:59:59.999`).toISOString() : undefined,
    duration_min: minutes(f.durationMin),
    duration_max: minutes(f.durationMax),
  }
}
