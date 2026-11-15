"""Proveedor de letras para LRCLIB (https://lrclib.net)."""
from __future__ import annotations

import httpx

from app.services.lyrics.matcher import calculate_match_score
from app.services.lyrics.providers.base import (
    MAX_CONTENT_BYTES,
    UA,
    BaseLyricsProvider,
    LyricCandidate,
)


class LRCLIBProvider(BaseLyricsProvider):
    @property
    def name(self) -> str:
        return "LRCLIB"

    async def search(
        self,
        *,
        query: str,
        title: str,
        artist: str,
        album: str,
        duration: float,
        isrc: str | None = None,
    ) -> list[LyricCandidate]:
        search_q = query.strip() or f"{title} {artist}".strip()
        if not search_q:
            return []

        candidates: list[LyricCandidate] = []
        async with httpx.AsyncClient(timeout=5.0, headers={"User-Agent": UA}) as client:
            try:
                resp = await client.get("https://lrclib.net/api/search", params={"q": search_q})
                if resp.status_code != 200:
                    return []
                items = resp.json()
            except Exception:
                return []

            if not isinstance(items, list):
                return []

            for item in items[:12]:
                if not isinstance(item, dict):
                    continue
                content = item.get("syncedLyrics") or item.get("plainLyrics")
                if not content or len(content.encode("utf-8")) > MAX_CONTENT_BYTES:
                    continue

                sync_type = "line" if item.get("syncedLyrics") else "plain"
                cand_title = item.get("trackName") or ""
                cand_artist = item.get("artistName") or ""
                cand_album = item.get("albumName") or ""
                cand_dur = float(item.get("duration") or 0.0)

                score = calculate_match_score(
                    target_title=title or query,
                    target_artist=artist,
                    target_duration=duration,
                    target_isrc=isrc,
                    cand_title=cand_title,
                    cand_artist=cand_artist,
                    cand_duration=cand_dur,
                    cand_isrc=None,
                )

                candidates.append(
                    LyricCandidate(
                        title=cand_title,
                        artist=cand_artist,
                        album=cand_album,
                        duration=cand_dur,
                        content=content,
                        source=self.name,
                        sync_type=sync_type,
                        match_score=score,
                        isrc=None,
                    )
                )

        return candidates
