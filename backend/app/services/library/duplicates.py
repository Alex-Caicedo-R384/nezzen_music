"""Posibles duplicados de la biblioteca (solo lectura: nunca borra ni fusiona canciones).

- ``exact``: mismo MD5 de Google Drive → exactamente el mismo archivo en varias rutas.
- ``probable``: mismo título y artista normalizados (minúsculas, sin acentos, sin añadidos
  entre paréntesis o corchetes) y duración parecida (±3 s), aunque cambien formato, bitrate
  o etiquetas secundarias. Es una sugerencia para revisar, no una certeza.

Primero se cargan solo las columnas necesarias para agrupar; después, únicamente las
canciones de la página pedida. Misma visibilidad que la biblioteca (sin papelera)."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Track
from app.services.library.queries import TrackFilters, apply_filters
from app.services.library.preferences import get_pref, set_pref
from app.services.text import normalize_search

DISMISSED_KEY = "library.duplicates.dismissed"

DURATION_TOLERANCE_MS = 3000
_BRACKETS = re.compile(r"\s*[\(\[\{][^\)\]\}]*[\)\]\}]")
# Añadidos que SÍ distinguen versiones (en vivo, acústica, remix, idioma…): no se ignoran.
_VERSION = re.compile(r"\b(live|en vivo|directo|acoustic|ac[uú]stic[oa]|remix|mix|instrumental|karaoke|japanese|korean|english|ver(sion)?|versi[oó]n|demo|edit|sped up|slowed|cover|tv size|short)\b", re.I)
_FEAT = re.compile(r"\s+(feat\.?|ft\.?|featuring|con|with)\s+.*$")
_NON_WORD = re.compile(r"[^\w]+")


def _norm_title(title: str) -> str:
    # Los paréntesis que marcan una versión distinta se conservan como parte del título.
    t = normalize_search(_BRACKETS.sub(lambda m: m.group(0) if _VERSION.search(m.group(0)) else "", title or ""))
    t = re.sub(r"\s+-\s+(remaster(ed)?|live|en vivo|radio edit|version|versión)\b.*$", "", t)
    return _NON_WORD.sub(" ", t).strip()


def _norm_artist(artist: str | None) -> str:
    a = normalize_search(artist or "")
    a = _FEAT.sub("", a)
    return _NON_WORD.sub(" ", a).strip()


@dataclass
class Group:
    id: str
    kind: str
    reason: str
    track_ids: list[str]


def _candidates(s: Session, account_id: str) -> list:
    stmt = apply_filters(select(Track.id, Track.md5_checksum, Track.title, Track.artist, Track.duration_ms, Track.title_from_tags), TrackFilters(account_id=account_id))
    return list(s.execute(stmt))


def exact_groups(rows: list) -> list[Group]:
    by_md5: dict[str, list[str]] = {}
    for r in rows:
        if r.md5_checksum:
            by_md5.setdefault(r.md5_checksum, []).append(r.id)
    return [Group(f"md5:{k}", "exact", "Mismo archivo (MD5 idéntico)", ids) for k, ids in by_md5.items() if len(ids) > 1]


def probable_groups(rows: list) -> list[Group]:
    by_key: dict[tuple[str, str], list] = {}
    for r in rows:
        title, artist = _norm_title(r.title), _norm_artist(r.artist)
        # Sin artista o con título tomado del nombre de archivo, la coincidencia no es fiable.
        if not title or not artist or not r.title_from_tags:
            continue
        by_key.setdefault((title, artist), []).append(r)
    out: list[Group] = []
    for (title, artist), items in by_key.items():
        if len(items) < 2:
            continue
        # Agrupar por duración: consecutivos a ≤ 3 s. Duración desconocida: solo entre sí.
        known = sorted((r for r in items if r.duration_ms), key=lambda r: r.duration_ms)
        unknown = [r for r in items if not r.duration_ms]
        clusters: list[list] = []
        for r in known:
            if clusters and r.duration_ms - clusters[-1][-1].duration_ms <= DURATION_TOLERANCE_MS:
                clusters[-1].append(r)
            else:
                clusters.append([r])
        if len(unknown) > 1:
            clusters.append(unknown)
        for i, c in enumerate(clusters):
            # Si todas son el mismo archivo, ya aparecen como idénticas.
            if len(c) > 1 and len({r.md5_checksum or r.id for r in c}) > 1:
                out.append(Group(f"title:{artist}|{title}|{i}", "probable", "Mismo título y artista · duración parecida", [r.id for r in c]))
    return out


def signature(track_ids: list[str]) -> str:
    """Identidad de un grupo para «no es duplicado»: el conjunto exacto de canciones. Si
    aparece otra copia nueva, el grupo cambia y se vuelve a mostrar."""
    return ",".join(sorted(track_ids))


def dismissed(s: Session, account_id: str) -> set[str]:
    row = get_pref(s, account_id, DISMISSED_KEY)
    try:
        return set(json.loads(row.value)) if row else set()
    except (ValueError, TypeError):
        return set()


def dismiss(s: Session, account_id: str, track_ids: list[str]) -> None:
    current = dismissed(s, account_id)
    current.add(signature(track_ids))
    set_pref(s, account_id, DISMISSED_KEY, sorted(current))


def restore_all(s: Session, account_id: str) -> None:
    set_pref(s, account_id, DISMISSED_KEY, [])


def find_duplicates(s: Session, account_id: str, kind: str, offset: int, limit: int) -> tuple[list[tuple[Group, list[Track]]], int, dict[str, int]]:
    rows = _candidates(s, account_id)
    hidden = dismissed(s, account_id)
    keep = lambda gs: [g for g in gs if signature(g.track_ids) not in hidden]  # noqa: E731
    exact, probable = keep(exact_groups(rows)), keep(probable_groups(rows))
    counts = {"dismissed": len(hidden), "exact": len(exact), "probable": len(probable), "exact_tracks": sum(len(g.track_ids) for g in exact), "probable_tracks": sum(len(g.track_ids) for g in probable)}
    groups = exact if kind == "exact" else probable
    titles = {r.id: (r.title or "").casefold() for r in rows}
    groups.sort(key=lambda g: (-len(g.track_ids), titles.get(g.track_ids[0], "")))
    page = groups[offset : offset + limit]
    ids = [i for g in page for i in g.track_ids]
    tracks = {t.id: t for t in s.scalars(select(Track).where(Track.id.in_(ids)))} if ids else {}
    return [(g, [tracks[i] for i in g.track_ids if i in tracks]) for g in page], len(groups), counts
