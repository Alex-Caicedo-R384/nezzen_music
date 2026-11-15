"""Proveedor de letras para LyricsPlus con sincronización silábica/palabra a palabra."""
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


def _stamp(value: object) -> str:
    if not isinstance(value, (float, int)) or not 0 <= value < 6_000_000:
        raise ValueError("Marca temporal inválida.")
    ms = round(value)
    return f"{ms // 60000:02}:{ms // 1000 % 60:02}.{ms % 1000:03}"


def _clean(text: str) -> str:
    return (
        text.replace("\n", " ")
        .replace("\r", " ")
        .replace("[", "（")
        .replace("]", "）")
        .replace("<", "‹")
        .replace(">", "›")
    )


class LyricsPlusProvider(BaseLyricsProvider):
    @property
    def name(self) -> str:
        return "LyricsPlus"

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
        t = title.strip() or query.strip()
        a = artist.strip()
        if not t:
            return []

        async with httpx.AsyncClient(timeout=5.0, headers={"User-Agent": UA}) as client:
            try:
                resp = await client.get(
                    "https://lyricsplus.prjktla.my.id/v2/lyrics/get",
                    params={
                        "title": t,
                        "artist": a,
                        "album": album or "",
                        "duration": str(round(duration)) if duration > 0 else "0",
                    },
                )
                if resp.status_code != 200:
                    return []
                data = resp.json()
            except Exception:
                return []

            if not isinstance(data, dict):
                return []

            lyrics_lines = data.get("lyrics") or []
            if not isinstance(lyrics_lines, list) or not lyrics_lines:
                return []

            output: list[str] = []
            has_word_sync = False

            for line in lyrics_lines[:2000]:
                if not isinstance(line, dict) or "time" not in line:
                    continue
                try:
                    line_stamp = f"[{_stamp(line['time'])}]"
                except ValueError:
                    continue

                words = line.get("syllabus") or []
                if words and isinstance(words, list):
                    has_word_sync = True
                    word_parts = [line_stamp]
                    for w in words:
                        if not isinstance(w, dict):
                            continue
                        start, length = w.get("time"), w.get("duration")
                        if not isinstance(start, (int, float)) or not isinstance(length, (int, float)) or length < 0:
                            continue
                        word_parts.append(f"<{_stamp(start)}>{_clean(str(w.get('text', '')))}<{_stamp(start + length)}>")
                    output.append("".join(word_parts))
                else:
                    output.append(f"{line_stamp}{_clean(str(line.get('text', '')))}")

            if not output:
                return []

            content = "\n".join(output)
            if len(content.encode("utf-8")) > MAX_CONTENT_BYTES:
                return []

            try:
                parse_lyrics(content)
            except Exception:
                return []

            meta = data.get("metadata") or {}
            cand_title = str(meta.get("title") or t)
            cand_artist = str(meta.get("artist") or a)
            cand_album = str(meta.get("album") or album)

            sync_type = "word" if has_word_sync else "line"
            score = calculate_match_score(
                target_title=title or query,
                target_artist=artist,
                target_duration=duration,
                target_isrc=isrc,
                cand_title=cand_title,
                cand_artist=cand_artist,
                cand_duration=duration,
                cand_isrc=None,
            )

            return [
                LyricCandidate(
                    title=cand_title,
                    artist=cand_artist,
                    album=cand_album,
                    duration=duration,
                    content=content,
                    source=self.name,
                    sync_type=sync_type,
                    match_score=score,
                    isrc=None,
                )
            ]
