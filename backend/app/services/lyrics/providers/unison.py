"""Proveedor de letras para Unison / Better Lyrics (https://unison.betterlyrics.org)."""
from __future__ import annotations

import httpx

from app.services.lyrics.matcher import calculate_match_score
from app.services.lyrics.parser import parse_lyrics
from app.services.lyrics.providers.base import (
    MAX_CONTENT_BYTES,
    UA,
    BaseLyricsProvider,
    LyricCandidate,
)
from app.services.lyrics.ttml import ttml_to_lrc


class UnisonProvider(BaseLyricsProvider):
    @property
    def name(self) -> str:
        return "Unison"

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
                resp = await client.get("https://unison.betterlyrics.org/lyrics/search", params={"q": search_q})
                if resp.status_code != 200:
                    return []
                body = resp.json()
            except Exception:
                return []

            if not isinstance(body, dict) or not body.get("success"):
                return []

            data_list = body.get("data")
            if not isinstance(data_list, list):
                return []

            # Filtrar y ordenar los resultados más relevantes por similitud preliminar
            scored_entries = []
            for item in data_list[:8]:
                if not isinstance(item, dict) or not item.get("id"):
                    continue
                cand_title = str(item.get("song") or "")
                cand_artist = str(item.get("artist") or "")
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
                scored_entries.append((score, item))

            scored_entries.sort(key=lambda x: x[0], reverse=True)

            # Obtener hasta los 3 mejores detalles
            for score, item in scored_entries[:3]:
                cand_id = item["id"]
                cand_title = str(item.get("song") or "")
                cand_artist = str(item.get("artist") or "")
                cand_album = str(item.get("album") or "")
                cand_dur = float(item.get("duration") or 0.0)

                try:
                    detail_resp = await client.get(f"https://unison.betterlyrics.org/lyrics/{cand_id}")
                    if detail_resp.status_code != 200:
                        continue
                    detail_body = detail_resp.json()
                    detail_data = detail_body.get("data") or {}
                    raw_lyrics = detail_data.get("lyrics") or ""
                except Exception:
                    continue

                if not raw_lyrics:
                    continue

                try:
                    content, sync_type = ttml_to_lrc(raw_lyrics)
                except Exception:
                    # Si no es TTML, verificar si ya viene en formato LRC
                    content = raw_lyrics
                    sync_type = "line"

                if not content or len(content.encode("utf-8")) > MAX_CONTENT_BYTES:
                    continue

                try:
                    parse_lyrics(content)
                except Exception:
                    continue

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
