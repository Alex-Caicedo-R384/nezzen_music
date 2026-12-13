"""Consultas de biblioteca: orden, paginación y filtros ejecutados en SQLite.

Todos los valores llegan como parámetros enlazados; los nombres de columna salen de una
lista blanca. La búsqueda usa ``search_text`` normalizado (sin acentos) con LIKE escapado.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from sqlalchemy import Select, and_, case, exists, func, not_, nulls_last, or_, select
from sqlalchemy.orm import Session

from app.models import Lyrics, MusicFolder, Track
from app.services.text import normalize_search

SORT_COLUMNS = {
    "title": Track.title.collate("NOCASE"),
    "artist": Track.artist.collate("NOCASE"),
    "album": Track.album.collate("NOCASE"),
    "genre": Track.genre.collate("NOCASE"),
    "duration_ms": Track.duration_ms,
    "year": Track.year,
    "modified_utc": Track.modified_utc,
    "added_utc": Track.added_utc,
    "extension": Track.extension,
    "size_bytes": Track.size_bytes,
    "availability": Track.availability,
    "track_number": Track.track_number,
    "bitrate_kbps": Track.bitrate_kbps,
    "sample_rate_hz": Track.sample_rate_hz,
}


@dataclass
class TrackFilters:
    account_id: str = ""  # obligatorio: toda consulta se limita a la cuenta de la sesión
    q: str | None = None
    artist: str | list[str] | None = None
    album: str | list[str] | None = None
    genre: str | list[str] | None = None
    formats: list[str] = field(default_factory=list)
    availability: list[str] = field(default_factory=list)
    metadata: list[str] = field(default_factory=list)
    lyrics: list[str] = field(default_factory=list)  # enhanced | synced | plain | none
    modified_from: datetime | None = None
    modified_to: datetime | None = None
    duration_min_ms: int | None = None
    duration_max_ms: int | None = None
    folder_id: str | None = None
    include_deleted: bool = False
    # Identidad exacta de las agrupaciones (sin NOCASE ni normalización): '' = sin valor.
    # album_key + album_artist_key identifican un álbum; album_key '' es «Sin álbum».
    album_key: str | None = None
    album_artist_key: str | None = None
    artist_key: str | None = None
    genre_key: str | None = None


# LRC mejorado: alguna marca por palabra ``<mm:ss`` en una letra sincronizada.
_ENHANCED = Lyrics.content.op("GLOB")("*<[0-9]*:[0-5][0-9]*>*")


def _lyrics_kind(kind: str):  # noqa: ANN202
    """Clase de letra guardada para la pista; «none» incluye las aún no consultadas."""
    has = Lyrics.content.is_not(None)
    match kind:
        case "enhanced":
            cond = and_(has, Lyrics.synced, _ENHANCED)
        case "synced":
            cond = and_(has, Lyrics.synced, not_(_ENHANCED))
        case "plain":
            cond = and_(has, not_(Lyrics.synced))
        case _:
            return ~exists().where(Lyrics.track_id == Track.id, has)
    return exists().where(Lyrics.track_id == Track.id, cond)


LYRICS_KINDS = ("enhanced", "synced", "plain", "none")


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# Segundos durante los que una canción recién incorporada y aún sin metadatos no se lista:
# la cola automática la lee enseguida y aparece ya con título, artista y portada. Pasado
# el plazo se muestra igualmente (cola pausada, sin conexión, error): nunca queda oculta.
# 0 = desactivado. Lo fija el arranque de la aplicación (``create_app``).
hide_pending_seconds: float = 0.0


def apply_filters(stmt: Select, f: TrackFilters) -> Select:
    if not f.account_id:
        raise ValueError("Consulta de biblioteca sin cuenta")
    conds = [Track.account_id == f.account_id]
    if f.q and f.q.strip():
        for term in normalize_search(f.q).split()[:8]:
            conds.append(Track.search_text.like(f"%{_escape_like(term)}%", escape="\\"))
    for col, values in ((Track.artist, f.artist), (Track.album, f.album), (Track.genre, f.genre)):
        if isinstance(values, str):
            values = [values]
        if values:
            conds.append(col.collate("NOCASE").in_(values))
    if f.formats:
        conds.append(Track.extension.in_(f.formats))
    if f.availability:
        conds.append(Track.availability.in_(f.availability))
    elif not f.include_deleted:
        # Las pistas ausentes o en la papelera no aparecen en la biblioteca ni en las colas;
        # el registro se conserva para poder mostrarlo con un filtro explícito y recuperarlo.
        conds.append(Track.availability.not_in(("deleted", "trashed", "missing")))
    if f.metadata:
        conds.append(Track.enrichment_state.in_(f.metadata))
    elif hide_pending_seconds > 0:
        cutoff = datetime.now(UTC) - timedelta(seconds=hide_pending_seconds)
        conds.append(or_(Track.enrichment_state != "pending", Track.added_utc < cutoff))
    if f.lyrics:
        conds.append(or_(*(_lyrics_kind(kind) for kind in f.lyrics if kind in LYRICS_KINDS)))
    if f.modified_from:
        conds.append(Track.modified_utc >= f.modified_from)
    if f.modified_to:
        conds.append(Track.modified_utc <= f.modified_to)
    if f.duration_min_ms is not None:
        conds.append(Track.duration_ms >= f.duration_min_ms)
    if f.duration_max_ms is not None:
        conds.append(Track.duration_ms <= f.duration_max_ms)
    if f.folder_id:
        conds.append(Track.folder_id == f.folder_id)
    if f.album_key is not None:
        if f.album_key == "":
            conds.append(_empty(Track.album))  # «Sin álbum»: un único grupo, sea cual sea el artista
        else:
            conds.append(Track.album == f.album_key)
            if f.album_artist_key is not None:
                conds.append(GROUP_ARTIST == f.album_artist_key)
    if f.artist_key is not None:
        conds.append(_empty(Track.artist) if f.artist_key == "" else Track.artist == f.artist_key)
    if f.genre_key is not None:
        conds.append(_empty(Track.genre) if f.genre_key == "" else Track.genre == f.genre_key)
    return stmt.where(and_(*conds))


def _empty(col):  # noqa: ANN001, ANN202
    return func.coalesce(col, "") == ""


# Artista que identifica un álbum: el artista del álbum y, si falta, el de la pista.
GROUP_ARTIST = func.coalesce(func.nullif(Track.album_artist, ""), func.nullif(Track.artist, ""), "")


def order_by(sort: str, order: str) -> list:
    """Orden estable y determinista (mismo criterio en la tabla, la localización y la cola).
    ``album_order``: álbum, disco y pista (orden natural de un álbum)."""
    tie = Track.id.desc() if order == "desc" else Track.id.asc()
    if sort == "album_order":
        cols = [Track.album.collate("NOCASE"), Track.disc_number, Track.track_number, Track.filename.collate("NOCASE")]
        return [nulls_last(c.desc() if order == "desc" else c.asc()) for c in cols] + [tie]
    col = SORT_COLUMNS[sort]
    return [nulls_last(col.desc() if order == "desc" else col.asc()), tie]


def count_tracks(s: Session, f: TrackFilters) -> int:
    return s.scalar(apply_filters(select(func.count()).select_from(Track), f)) or 0


def list_tracks(s: Session, f: TrackFilters, sort: str, order: str, offset: int, limit: int) -> tuple[list[Track], int]:
    total = count_tracks(s, f)
    stmt = apply_filters(select(Track), f).order_by(*order_by(sort, order)).offset(offset).limit(limit)
    return list(s.scalars(stmt)), total


MAX_IDS = 100_000


def ordered_ids(s: Session, f: TrackFilters, sort: str, order: str, limit: int = MAX_IDS) -> list[str]:
    """IDs para la cola en el orden vigente, hasta el límite solicitado.
    Solo se transfieren IDs: ~40 bytes por canción."""
    return list(s.scalars(apply_filters(select(Track.id), f).order_by(*order_by(sort, order)).limit(limit)))


def position_of(s: Session, f: TrackFilters, sort: str, order: str, track_id: str) -> tuple[int | None, int]:
    """Localiza en SQLite sin transferir IDs ni aplicar el límite de la cola.

    La numeración se calcula antes de filtrar por ID para conservar la posición real
    dentro de la colección completa y el mismo orden estable que la tabla.
    """
    ranked = apply_filters(select(
        Track.id,
        func.row_number().over(order_by=order_by(sort, order)).label("position"),
        func.count().over().label("total"),
    ), f).subquery()
    row = s.execute(select(ranked.c.position, ranked.c.total).where(ranked.c.id == track_id)).one_or_none()
    if row is None:
        return None, count_tracks(s, f)
    return row.position - 1, row.total


def _counts(s: Session, col, f: TrackFilters | None = None, limit: int | None = None) -> list[tuple[str, int]]:  # noqa: ANN001
    stmt = select(col, func.count()).select_from(Track).where(col.is_not(None), col != "")
    if f is not None:
        stmt = apply_filters(stmt, f)
    stmt = stmt.group_by(col).order_by(func.count().desc(), col)
    if limit:
        stmt = stmt.limit(limit)
    return [(str(v), int(c)) for v, c in s.execute(stmt)]


def stats(s: Session, account_id: str) -> dict:
    visible = TrackFilters(account_id=account_id)
    total = s.scalar(select(func.count()).select_from(Track).where(Track.account_id == account_id)) or 0
    base = apply_filters(select(func.count(), func.coalesce(func.sum(Track.size_bytes), 0), func.coalesce(func.sum(Track.duration_ms), 0)).select_from(Track), visible)
    count, size, duration = s.execute(base).one()
    return {
        "total": total,
        "visible": count,
        "total_size_bytes": int(size),
        "total_duration_ms": int(duration),
        "by_availability": _counts(s, Track.availability, TrackFilters(account_id=account_id, include_deleted=True)),
        "by_metadata": _counts(s, Track.enrichment_state, visible),
        "by_format": _counts(s, Track.extension, visible),
        "folders": s.scalar(select(func.count()).select_from(MusicFolder).where(MusicFolder.account_id == account_id)) or 0,
        "last_scan_utc": s.scalar(select(func.max(MusicFolder.last_scan_utc)).where(MusicFolder.account_id == account_id)),
    }


def filter_options(s: Session, account_id: str) -> dict:
    visible = TrackFilters(account_id=account_id)
    return {
        "artists": _counts(s, Track.artist, visible, 500),
        "albums": _counts(s, Track.album, visible, 500),
        "genres": _counts(s, Track.genre, visible, 200),
        "formats": _counts(s, Track.extension, visible),
        "availability": _counts(s, Track.availability, TrackFilters(account_id=account_id, include_deleted=True)),
        "metadata": _counts(s, Track.enrichment_state, visible),
        "lyrics": [(kind, n) for kind in LYRICS_KINDS if (n := count_tracks(s, TrackFilters(account_id=account_id, lyrics=[kind])))],
    }


def folder_counts(s: Session, account_id: str) -> dict[str, tuple[int, int]]:
    missing = func.sum(case((Track.availability.in_(("missing", "unavailable", "trashed")), 1), else_=0))
    stmt = select(Track.folder_id, func.count(), missing).where(Track.account_id == account_id, Track.availability != "deleted").group_by(Track.folder_id)
    return {fid: (int(c), int(m or 0)) for fid, c, m in s.execute(stmt)}


# --- Agrupaciones (E5): álbumes, artistas y géneros paginados en SQLite --------------------
# La identidad es el valor EXACTO de los metadatos (sin plegar mayúsculas ni acentos): dos
# «Greatest Hits» de artistas distintos son álbumes distintos. Solo las canciones sin álbum
# se reúnen en un único grupo «Sin álbum». Se respeta la vista por defecto (sin papelera).

GROUP_SORTS = {"name", "artist", "tracks", "year", "recent"}
VALUE_FIELDS = {"artist": Track.artist, "album": Track.album, "genre": Track.genre}


def _cover():  # noqa: ANN202
    """Una portada real del grupo: 'hash|track_id' de la pista con mayor hash."""
    return func.max(case((Track.artwork_hash.is_not(None), Track.artwork_hash + "|" + Track.id), else_=None))


def _split_cover(raw: str | None) -> dict | None:
    if not raw:
        return None
    digest, _, track_id = raw.partition("|")
    return {"track_id": track_id, "hash": digest}


def _page(s: Session, grouped: Select, order: list, offset: int, limit: int):  # noqa: ANN202
    total = s.scalar(select(func.count()).select_from(grouped.subquery())) or 0
    rows = s.execute(grouped.order_by(*order).offset(offset).limit(limit)).all()
    return rows, total


def list_albums(s: Session, account_id: str, q: str | None, sort: str, order: str, offset: int, limit: int) -> tuple[list[dict], int]:
    album = func.coalesce(Track.album, "")
    artist = case((album == "", ""), else_=GROUP_ARTIST)
    grouped = apply_filters(select(
        album.label("album"), artist.label("artist"), func.count().label("tracks"),
        func.coalesce(func.sum(Track.duration_ms), 0).label("duration_ms"), func.max(Track.year).label("year"),
        func.max(Track.added_utc).label("recent"), _cover().label("cover"),
    ).select_from(Track), TrackFilters(account_id=account_id)).group_by(album, artist)
    if q and q.strip():
        like = f"%{_escape_like(q.strip())}%"
        grouped = grouped.having(album.like(like, escape="\\") | artist.like(like, escape="\\"))
    desc = order == "desc"
    key = {"name": album.collate("NOCASE"), "artist": artist.collate("NOCASE"), "tracks": func.count(),
           "year": func.max(Track.year), "recent": func.max(Track.added_utc)}[sort]
    # «Sin álbum» siempre al final; después orden pedido y desempate estable.
    order_cols = [case((album == "", 1), else_=0), nulls_last(key.desc() if desc else key.asc()), album, artist]
    rows, total = _page(s, grouped, order_cols, offset, limit)
    return [{"album": r.album or None, "artist": r.artist or None, "tracks": r.tracks, "duration_ms": r.duration_ms,
             "year": r.year, "cover": _split_cover(r.cover)} for r in rows], total


def list_artists(s: Session, account_id: str, q: str | None, sort: str, order: str, offset: int, limit: int) -> tuple[list[dict], int]:
    artist = func.coalesce(Track.artist, "")
    grouped = apply_filters(select(
        artist.label("artist"), func.count().label("tracks"),
        func.count(func.distinct(func.nullif(Track.album, ""))).label("albums"),
        func.max(Track.added_utc).label("recent"),
    ).select_from(Track), TrackFilters(account_id=account_id)).group_by(artist)
    if q and q.strip():
        grouped = grouped.having(artist.like(f"%{_escape_like(q.strip())}%", escape="\\"))
    desc = order == "desc"
    key = {"name": artist.collate("NOCASE"), "artist": artist.collate("NOCASE"), "tracks": func.count(),
           "year": func.max(Track.year), "recent": func.max(Track.added_utc)}[sort]
    rows, total = _page(s, grouped, [case((artist == "", 1), else_=0), nulls_last(key.desc() if desc else key.asc()), artist], offset, limit)
    names = [r.artist for r in rows]
    covers: dict[str, list[dict]] = {n: [] for n in names}
    if names:
        # Hasta 4 portadas distintas por artista de la página (una consulta, con ventana).
        ranked = apply_filters(select(
            artist.label("artist"), Track.id.label("track_id"), Track.artwork_hash.label("hash"),
            func.row_number().over(partition_by=[artist, Track.artwork_hash], order_by=Track.id).label("dup"),
        ).select_from(Track), TrackFilters(account_id=account_id)).where(
            artist.in_(names), Track.artwork_hash.is_not(None)).subquery()
        numbered = select(ranked.c.artist, ranked.c.track_id, ranked.c.hash,
                          func.row_number().over(partition_by=ranked.c.artist, order_by=ranked.c.hash).label("n")
                          ).where(ranked.c.dup == 1).subquery()
        for r in s.execute(select(numbered).where(numbered.c.n <= 4)):
            covers[r.artist].append({"track_id": r.track_id, "hash": r.hash})
    return [{"artist": r.artist or None, "tracks": r.tracks, "albums": r.albums, "covers": covers[r.artist]} for r in rows], total


def list_genres(s: Session, account_id: str, q: str | None, sort: str, order: str, offset: int, limit: int) -> tuple[list[dict], int]:
    genre = func.coalesce(Track.genre, "")
    grouped = apply_filters(select(
        genre.label("genre"), func.count().label("tracks"),
        func.count(func.distinct(func.nullif(Track.artist, ""))).label("artists"), _cover().label("cover"),
    ).select_from(Track), TrackFilters(account_id=account_id)).group_by(genre)
    if q and q.strip():
        grouped = grouped.having(genre.like(f"%{_escape_like(q.strip())}%", escape="\\"))
    desc = order == "desc"
    key = func.count() if sort == "tracks" else genre.collate("NOCASE")
    rows, total = _page(s, grouped, [case((genre == "", 1), else_=0), key.desc() if desc else key.asc(), genre], offset, limit)
    return [{"genre": r.genre or None, "tracks": r.tracks, "artists": r.artists, "cover": _split_cover(r.cover)} for r in rows], total


def distinct_values(s: Session, account_id: str, field_name: str, q: str | None, offset: int, limit: int) -> tuple[list[tuple[str, int]], int]:
    """Valores de un filtro con búsqueda y paginación (sin el límite fijo de 500)."""
    col = VALUE_FIELDS[field_name]
    stmt = apply_filters(select(col.label("value"), func.count().label("n")).select_from(Track), TrackFilters(account_id=account_id)
                         ).where(col.is_not(None), col != "").group_by(col)
    if q and q.strip():
        stmt = stmt.where(col.like(f"%{_escape_like(q.strip())}%", escape="\\"))
    rows, total = _page(s, stmt, [func.count().desc(), col.collate("NOCASE"), col], offset, limit)
    return [(r.value, r.n) for r in rows], total
