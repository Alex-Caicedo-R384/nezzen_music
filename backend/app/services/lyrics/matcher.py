"""Comparación y puntuación de candidatos de letras frente a la pista de destino.

Evalúa y clasifica candidatos según ISRC, título, artista y duración,
priorizando la sincronización REAL por palabra/sílaba > por línea > texto plano.
"""
from __future__ import annotations

import difflib
import re
import unicodedata

_FEATURE_RE = re.compile(r"\b(?:feat\.?|ft\.?|featuring|with|con)\b.*$", re.IGNORECASE)
_CLEAN_RE = re.compile(r"[^\w\s]", re.UNICODE)


def normalize_text(text: str | None) -> str:
    """Normaliza texto para comparaciones insensibles a mayúsculas, tildes y colaboraciones."""
    if not text:
        return ""
    # Quitar marcas diacríticas
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    # Quitar sufijos de colaboraciones comunes
    no_feat = _FEATURE_RE.sub("", stripped)
    # Quitar paréntesis o corchetes explicativos como (Remastered) o (Live)
    no_parens = re.sub(r"[\(\[\{].*?[\)\]\}]", "", no_feat)
    # Quitar puntuación y espacios redundantes
    clean = _CLEAN_RE.sub(" ", no_parens).lower().strip()
    return " ".join(clean.split())


def similarity_ratio(a: str, b: str) -> float:
    """Calcula similitud difflib entre dos textos normalizados."""
    norm_a = normalize_text(a)
    norm_b = normalize_text(b)
    if not norm_a and not norm_b:
        return 1.0
    if not norm_a or not norm_b:
        return 0.0
    if norm_a == norm_b:
        return 1.0
    # Comprobar si uno contiene completamente al otro
    if norm_a in norm_b or norm_b in norm_a:
        shorter = min(len(norm_a), len(norm_b))
        longer = max(len(norm_a), len(norm_b))
        return max(0.85, shorter / longer)
    # Similitud difflib
    return difflib.SequenceMatcher(None, norm_a, norm_b).ratio()


def duration_score(target_s: float | None, candidate_s: float | None) -> float:
    """Calcula puntuación de 0 a 100 basada en la diferencia de duración en segundos."""
    if not target_s or not candidate_s or target_s <= 0 or candidate_s <= 0:
        return 50.0  # Sin penalización ni beneficio si falta duración
    diff = abs(target_s - candidate_s)
    if diff <= 1.5:
        return 100.0
    if diff <= 3.0:
        return 90.0
    if diff <= 6.0:
        return 75.0
    if diff <= 12.0:
        return 50.0
    if diff <= 25.0:
        return 20.0
    return 0.0


def calculate_match_score(
    *,
    target_title: str,
    target_artist: str,
    target_duration: float | None,
    target_isrc: str | None,
    cand_title: str,
    cand_artist: str,
    cand_duration: float | None,
    cand_isrc: str | None,
) -> int:
    """Calcula el porcentaje de coincidencia global (0 a 100)."""
    # Coincidencia exacta de ISRC
    if target_isrc and cand_isrc:
        clean_target = re.sub(r"[^A-Za-z0-9]", "", target_isrc).upper()
        clean_cand = re.sub(r"[^A-Za-z0-9]", "", cand_isrc).upper()
        if clean_target and clean_target == clean_cand:
            return 100

    title_sim = similarity_ratio(target_title, cand_title)
    artist_sim = similarity_ratio(target_artist, cand_artist)
    dur_score = duration_score(target_duration, cand_duration)

    # Si el título difiere por completo, penalizar severamente
    if title_sim < 0.3:
        return round(title_sim * 30)

    # Ponderación: 45% título, 35% artista, 20% duración
    total = (title_sim * 45.0) + (artist_sim * 35.0) + (dur_score * 0.20)
    return max(0, min(100, round(total)))


SYNC_TIERS = {
    "word": 3,
    "line": 2,
    "plain": 1,
}


def sort_candidates[T](
    candidates: list[T],
    get_sync_type: callable,
    get_score: callable,
) -> list[T]:
    """Ordena candidatos priorizando:

    1. Sincronización REAL por palabra/sílaba (word)
    2. Sincronización por línea (line)
    3. Texto normal (plain)
    4. Mayor puntuación de coincidencia (match_score)
    """
    return sorted(
        candidates,
        key=lambda c: (
            SYNC_TIERS.get(get_sync_type(c), 0),
            get_score(c),
        ),
        reverse=True,
    )
