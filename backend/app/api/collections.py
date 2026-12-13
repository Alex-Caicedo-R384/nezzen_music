from __future__ import annotations

import unicodedata
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import current_account, db
from app.models import Account, FavoriteTrack, Playlist, PlaylistTrack, Track, TrackPlayStats

router = APIRouter(prefix="/collections", tags=["collections"])


def _norm(value: str | None) -> str:
    text = (value or "").casefold().strip()
    return "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))


def _track_json(t: Track) -> dict:
    return {"id": t.id, "folder_id": t.folder_id, "title": t.title, "title_is_provisional": not t.title_from_tags,
            "filename": t.filename, "extension": t.extension, "artist": t.artist, "album_artist": t.album_artist,
            "album": t.album, "genre": t.genre, "year": t.year, "duration_ms": t.duration_ms,
            "artwork_state": t.artwork_state, "artwork_hash": t.artwork_hash, "size_bytes": t.size_bytes,
            "modified_utc": t.modified_utc, "added_utc": t.added_utc, "enrichment_state": t.enrichment_state,
            "availability": t.availability, "sync_state": t.sync_state}


class FavoriteIn(BaseModel):
    favorite: bool


class PlaylistIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    track_ids: list[str] = Field(default_factory=list, max_length=5000)


class ImportTrack(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    artist: str = Field(default="", max_length=500)
    album: str = Field(default="", max_length=500)
    position: int | None = Field(default=None, ge=0)
    play_count: int | None = Field(default=None, ge=0, le=2_147_483_647)
    last_played_utc: datetime | None = None


class ImportPlaylist(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    tracks: list[ImportTrack] = Field(max_length=5000)


class ImportIn(BaseModel):
    playlists: list[ImportPlaylist] = Field(default_factory=list, max_length=100)
    favorites: list[ImportTrack] = Field(default_factory=list, max_length=5000)
    stats: list[ImportTrack] = Field(default_factory=list, max_length=10000)


class ImportApplyIn(ImportIn):
    confirmed: bool


def _matcher(s: Session, account_id: str):
    # Build stable metadata indexes once; matching never merges library identities.
    tracks = s.scalars(select(Track).where(Track.account_id == account_id, Track.availability.notin_(["missing", "deleted", "trashed"]))).all()
    exact: dict[tuple[str, str, str], list[Track]] = {}
    by_artist: dict[tuple[str, str], list[Track]] = {}
    for track in tracks:
        title, artist, album = _norm(track.title), _norm(track.artist), _norm(track.album)
        exact.setdefault((title, artist, album), []).append(track)
        by_artist.setdefault((title, artist), []).append(track)

    def match(item: ImportTrack) -> list[Track]:
        title, artist, album = _norm(item.title), _norm(item.artist), _norm(item.album)
        result = exact.get((title, artist, album), [])
        return result if result or album else by_artist.get((title, artist), [])

    return match


def _resolve(s: Session, account_id: str, payload: ImportIn) -> tuple[list[dict], dict[str, list[tuple[ImportTrack, str]]]]:
    match = _matcher(s, account_id)
    details: list[dict] = []
    resolved: dict[str, list[tuple[ImportTrack, str]]] = {"favorites": [], "stats": [], "playlists": []}
    for kind, values in [("favorite", payload.favorites), ("stats", payload.stats)]:
        for item in values:
            matches = match(item)
            status = "matched" if len(matches) == 1 else "ambiguous" if len(matches) > 1 else "not_found"
            details.append({"kind": kind, "title": item.title, "artist": item.artist, "album": item.album,
                            "status": status, "track_id": matches[0].id if len(matches) == 1 else None,
                            "candidates": [{"id": t.id, "title": t.title, "artist": t.artist, "album": t.album} for t in matches[:5]]})
            if len(matches) == 1:
                resolved["favorites" if kind == "favorite" else "stats"].append((item, matches[0].id))
    for playlist in payload.playlists:
        for item in playlist.tracks:
            matches = match(item)
            status = "matched" if len(matches) == 1 else "ambiguous" if len(matches) > 1 else "not_found"
            details.append({"kind": "playlist", "playlist": playlist.name, "position": item.position,
                            "title": item.title, "artist": item.artist, "album": item.album, "status": status,
                            "track_id": matches[0].id if len(matches) == 1 else None,
                            "candidates": [{"id": t.id, "title": t.title, "artist": t.artist, "album": t.album} for t in matches[:5]]})
            if len(matches) == 1:
                resolved["playlists"].append((item, matches[0].id))
    return details, resolved


def _item_key(item: ImportTrack) -> tuple[str, str, str]:
    return (_norm(item.title), _norm(item.artist), _norm(item.album))


@router.put("/tracks/{track_id}/favorite")
def set_favorite(track_id: str, body: FavoriteIn, s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> dict:
    track = s.get(Track, track_id)
    if track is None or track.account_id != account.id:
        raise HTTPException(404, "Canción no encontrada")
    row = s.get(FavoriteTrack, (account.id, track_id))
    if body.favorite and row is None:
        s.add(FavoriteTrack(account_id=account.id, track_id=track_id))
    elif not body.favorite and row is not None:
        s.delete(row)
    s.commit()
    return {"track_id": track_id, "favorite": body.favorite}


@router.get("/favorites")
def favorites(s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> dict:
    rows = s.execute(select(Track).join(FavoriteTrack, FavoriteTrack.track_id == Track.id)
                     .where(FavoriteTrack.account_id == account.id, Track.account_id == account.id)
                     .order_by(FavoriteTrack.created_utc.desc(), Track.title.collate("NOCASE"))).scalars().all()
    return {"items": [_track_json(t) for t in rows], "total": len(rows)}


@router.get("")
def playlists(s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> list[dict]:
    rows = s.scalars(select(Playlist).where(Playlist.account_id == account.id).order_by(Playlist.name.collate("NOCASE"))).all()
    return [{"id": p.id, "name": p.name, "track_count": s.scalar(select(func.count()).select_from(PlaylistTrack).where(PlaylistTrack.playlist_id == p.id)) or 0} for p in rows]


@router.post("")
def create_playlist(body: PlaylistIn, s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> dict:
    ids = list(dict.fromkeys(body.track_ids))
    tracks = list(s.scalars(select(Track).where(Track.account_id == account.id, Track.id.in_(ids)))) if ids else []
    if len(tracks) != len(ids):
        raise HTTPException(400, "Una o más canciones no pertenecen a esta biblioteca")
    playlist = Playlist(account_id=account.id, name=body.name.strip())
    s.add(playlist)
    s.flush()
    s.add_all(PlaylistTrack(playlist_id=playlist.id, track_id=track_id, position=i) for i, track_id in enumerate(ids))
    s.commit()
    return {"id": playlist.id, "name": playlist.name, "track_count": len(ids)}


@router.get("/most-played")
def most_played(s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> dict:
    rows = s.execute(select(Track, TrackPlayStats.play_count, TrackPlayStats.last_played_utc)
                     .join(TrackPlayStats, TrackPlayStats.track_id == Track.id)
                     .where(TrackPlayStats.account_id == account.id, Track.account_id == account.id)
                     .order_by(TrackPlayStats.play_count.desc(), Track.title.collate("NOCASE")).limit(500)).all()
    return {"items": [{"track": _track_json(t), "play_count": count, "last_played_utc": last} for t, count, last in rows], "total": len(rows)}


@router.get("/{playlist_id}")
def playlist_detail(playlist_id: str, s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> dict:
    playlist = s.get(Playlist, playlist_id)
    if playlist is None or playlist.account_id != account.id:
        raise HTTPException(404, "Lista no encontrada")
    items = s.execute(select(Track).join(PlaylistTrack, PlaylistTrack.track_id == Track.id)
                      .where(PlaylistTrack.playlist_id == playlist.id, Track.account_id == account.id)
                      .order_by(PlaylistTrack.position)).scalars().all()
    return {"id": playlist.id, "name": playlist.name, "items": [_track_json(t) for t in items], "total": len(items)}


@router.delete("/{playlist_id}")
def delete_playlist(playlist_id: str, s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> dict:
    playlist = s.get(Playlist, playlist_id)
    if playlist is None or playlist.account_id != account.id:
        raise HTTPException(404, "Lista no encontrada")
    s.delete(playlist)
    s.commit()
    return {"deleted": True}


@router.post("/import/preview")
def import_preview(body: ImportIn, s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> dict:
    details, _ = _resolve(s, account.id, body)
    return {"items": details,
            "matched": sum(item["status"] == "matched" for item in details),
            "ambiguous": sum(item["status"] == "ambiguous" for item in details),
            "not_found": sum(item["status"] == "not_found" for item in details)}


@router.post("/import/apply")
def import_apply(body: ImportApplyIn, s: Annotated[Session, Depends(db)], account: Annotated[Account, Depends(current_account)]) -> dict:
    if not body.confirmed:
        raise HTTPException(400, "La importación requiere confirmación explícita")
    details, resolved = _resolve(s, account.id, body)
    stats_matches = {_item_key(item): track_id for item, track_id in resolved["stats"]}
    playlist_matches = {_item_key(item): track_id for item, track_id in resolved["playlists"]}
    favorite_ids = {track_id for _item, track_id in resolved["favorites"]}
    favorites_added = 0
    for track_id in favorite_ids:
        if s.get(FavoriteTrack, (account.id, track_id)) is None:
            s.add(FavoriteTrack(account_id=account.id, track_id=track_id)); favorites_added += 1
    stats_updated = 0
    for item in body.stats:
        track_id = stats_matches.get(_item_key(item))
        if not track_id or item.play_count is None: continue
        row = s.get(TrackPlayStats, (account.id, track_id))
        if row is None:
            row = TrackPlayStats(account_id=account.id, track_id=track_id); s.add(row)
        row.play_count = item.play_count
        row.last_played_utc = item.last_played_utc
        stats_updated += 1
    playlists_added = 0
    imported_playlist_names: list[str] = []
    for source in body.playlists:
        playlist = s.scalar(select(Playlist).where(Playlist.account_id == account.id, Playlist.name == source.name))
        name = source.name
        if playlist is not None:
            name = f"{source.name} (Musicolet)"
            if s.scalar(select(Playlist.id).where(Playlist.account_id == account.id, Playlist.name == name)) is not None:
                continue  # Reimport is idempotent and leaves the user's saved version untouched.
            suffix = 2
            while s.scalar(select(Playlist.id).where(Playlist.account_id == account.id, Playlist.name == name)) is not None:
                name = f"{source.name} (Musicolet {suffix})"
                suffix += 1
        playlist = Playlist(account_id=account.id, name=name)
        s.add(playlist); s.flush()
        seen: set[str] = set()
        for item in source.tracks:
            track_id = playlist_matches.get(_item_key(item))
            if track_id and track_id not in seen:
                s.add(PlaylistTrack(playlist_id=playlist.id, track_id=track_id, position=item.position if item.position is not None else len(seen)))
                seen.add(track_id)
        playlists_added += 1
        imported_playlist_names.append(name)
    s.commit()
    return {"favorites_added": favorites_added, "tracks_updated": stats_updated, "playlists_added": playlists_added, "playlist_names": imported_playlist_names,
            "unmatched": sum(i["status"] != "matched" for i in details)}
