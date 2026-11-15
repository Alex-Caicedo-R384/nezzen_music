"""Agregador modular de letras con caché ligera, concurrencia acotada y clasificación priorizada."""
from __future__ import annotations

import asyncio
import hashlib
import time
from collections import OrderedDict
from threading import Lock

from app.services.lyrics.matcher import sort_candidates
from app.services.lyrics.providers.base import BaseLyricsProvider, LyricCandidate
from app.services.lyrics.providers.lrclib import LRCLIBProvider
from app.services.lyrics.providers.lrcred import LRCRedProvider
from app.services.lyrics.providers.lyricsplus import LyricsPlusProvider
from app.services.lyrics.providers.unison import UnisonProvider

CACHE_TTL_SECONDS = 300  # 5 minutos
CACHE_MAX_ENTRIES = 120


class LyricsAggregator:
    def __init__(self, providers: list[BaseLyricsProvider] | None = None) -> None:
        self.providers: list[BaseLyricsProvider] = providers or [
            LyricsPlusProvider(),
            LRCRedProvider(),
            UnisonProvider(),
            LRCLIBProvider(),
        ]
        self._cache: OrderedDict[str, tuple[float, list[LyricCandidate]]] = OrderedDict()
        self._cache_lock = Lock()

    def _cache_key(
        self,
        query: str,
        title: str,
        artist: str,
        album: str,
        duration: float,
        isrc: str | None,
    ) -> str:
        raw = f"{query.strip().lower()}|{title.strip().lower()}|{artist.strip().lower()}|{album.strip().lower()}|{round(duration)}|{(isrc or '').strip().upper()}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    def _get_cache(self, key: str) -> list[LyricCandidate] | None:
        with self._cache_lock:
            if key in self._cache:
                expires_at, items = self._cache[key]
                if time.monotonic() < expires_at:
                    self._cache.move_to_end(key)
                    return items
                del self._cache[key]
        return None

    def _set_cache(self, key: str, items: list[LyricCandidate]) -> None:
        with self._cache_lock:
            while len(self._cache) >= CACHE_MAX_ENTRIES:
                self._cache.popitem(last=False)
            self._cache[key] = (time.monotonic() + CACHE_TTL_SECONDS, items)

    async def search(
        self,
        *,
        query: str = "",
        title: str = "",
        artist: str = "",
        album: str = "",
        duration: float = 0.0,
        isrc: str | None = None,
    ) -> list[LyricCandidate]:
        """Consulta todos los proveedores activos en paralelo con aislamiento de errores."""
        key = self._cache_key(query, title, artist, album, duration, isrc)
        cached = self._get_cache(key)
        if cached is not None:
            return cached

        tasks = [
            provider.search(
                query=query,
                title=title,
                artist=artist,
                album=album,
                duration=duration,
                isrc=isrc,
            )
            for provider in self.providers
        ]

        # Concurrencia limitada y timeout global acotado
        try:
            results = await asyncio.wait_for(
                asyncio.gather(*tasks, return_exceptions=True),
                timeout=7.0,
            )
        except TimeoutError:
            results = []

        all_candidates: list[LyricCandidate] = []
        for r in results:
            if isinstance(r, list):
                all_candidates.extend(r)

        # Deduplicar por contenido hash y normalización
        seen_contents: set[str] = set()
        deduped: list[LyricCandidate] = []
        for cand in all_candidates:
            # Hash del contenido ignorando espacios en blanco finales
            content_hash = hashlib.sha256(cand.content.strip().encode("utf-8")).hexdigest()
            if content_hash in seen_contents:
                continue
            seen_contents.add(content_hash)
            deduped.append(cand)

        # Clasificación estricta:
        # 1) Sincronización REAL por palabra/sílaba (word)
        # 2) Sincronización por línea (line)
        # 3) Texto plano (plain)
        # 4) Mayor porcentaje de coincidencia
        sorted_candidates = sort_candidates(
            deduped,
            get_sync_type=lambda c: c.sync_type,
            get_score=lambda c: c.match_score,
        )

        final_candidates = sorted_candidates[:16]
        self._set_cache(key, final_candidates)
        return final_candidates


_DEFAULT_AGGREGATOR = LyricsAggregator()


def get_default_aggregator() -> LyricsAggregator:
    return _DEFAULT_AGGREGATOR
