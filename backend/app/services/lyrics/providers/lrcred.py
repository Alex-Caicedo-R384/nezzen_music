"""Proveedor de letras para lrc.red (soporta ISRC, TTML palabra por palabra y LRC)."""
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


class LRCRedProvider(BaseLyricsProvider):
    @property
    def name(self) -> str:
        return "lrc.red"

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
        candidates: list[LyricCandidate] = []
        search_terms = []
        if isrc:
            search_terms.append(isrc.strip())
        base_q = query.strip() or f"{title} {artist}".strip()
        if base_q and base_q not in search_terms:
            search_terms.append(base_q)

        if not search_terms:
            return []

        async with httpx.AsyncClient(timeout=5.0, headers={"User-Agent": UA}) as client:
            hits: list[dict] = []
            seen_isrcs: set[str] = set()

            for term in search_terms[:2]:
                try:
                    resp = await client.get("https://lrc.red/search.json", params={"q": term})
                    if resp.status_code == 200:
                        data = resp.json()
                        for hit in data.get("hits", [])[:6]:
                            hit_isrc = hit.get("isrc")
                            if hit_isrc and hit_isrc not in seen_isrcs:
                                seen_isrcs.add(hit_isrc)
                                hits.append(hit)
                except Exception:
                    continue

            # Procesar hasta los 3 mejores resultados para no exceder presupuestos
            for hit in hits[:3]:
                cand_isrc = hit.get("isrc")
                if not cand_isrc:
                    continue
                cand_title = hit.get("title") or ""
                cand_artist = hit.get("artist") or ""
                cand_album = hit.get("album") or ""
                cand_dur = float(hit.get("duration") or 0.0)

                score = calculate_match_score(
                    target_title=title or query,
                    target_artist=artist,
                    target_duration=duration,
                    target_isrc=isrc,
                    cand_title=cand_title,
                    cand_artist=cand_artist,
                    cand_duration=cand_dur,
                    cand_isrc=cand_isrc,
                )

                # Obtener detalles del archivo en /s/{isrc}.json
                try:
                    detail_resp = await client.get(f"https://lrc.red/s/{cand_isrc}.json")
                    if detail_resp.status_code != 200:
                        continue
                    details = detail_resp.json()
                    files = details.get("files") or {}
                except Exception:
                    continue

                content: str | None = None
                sync_type = "line"

                # Priorizar TTML si sync es 'word'
                ttml_url = files.get("ttml")
                if ttml_url and details.get("sync") == "word":
                    try:
                        ttml_resp = await client.get(ttml_url)
                        if ttml_resp.status_code == 200:
                            parsed_lrc, parsed_sync = ttml_to_lrc(ttml_resp.text)
                            content = parsed_lrc
                            sync_type = parsed_sync
                    except Exception:
                        content = None

                # Si no hubo TTML por palabra o falló, buscar archivo .lrc
                if not content and files.get("lrc"):
                    try:
                        lrc_resp = await client.get(files["lrc"])
                        if lrc_resp.status_code == 200:
                            content = lrc_resp.text
                            sync_type = "line"
                    except Exception:
                        content = None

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
                        isrc=cand_isrc,
                    )
                )

        return candidates
