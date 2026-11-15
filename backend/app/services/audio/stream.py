"""Contrato de streaming local ``GET /api/tracks/{id}/stream`` (preparado para la Entrega D).

El backend reenvía rangos de Drive con sus credenciales; el navegador nunca ve tokens.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


class RangeNotSatisfiable(ValueError):
    pass


@dataclass(frozen=True)
class ByteRange:
    start: int
    end: int  # inclusivo

    @property
    def length(self) -> int:
        return self.end - self.start + 1

    def header(self) -> str:
        return f"bytes={self.start}-{self.end}"

    def content_range(self, size: int) -> str:
        return f"bytes {self.start}-{self.end}/{size}"


def parse_range(header: str | None, size: int) -> ByteRange | None:
    """Analiza un único rango ``bytes=``. ``None`` = sin rango (respuesta 200 completa).
    Rangos múltiples no se admiten (se sirve el primero no es estándar: se rechazan)."""
    if not header:
        return None
    m = RANGE_RE.match(header.strip())
    if not m or size <= 0:
        raise RangeNotSatisfiable(header)
    a, b = m.groups()
    if a == "" and b == "":
        raise RangeNotSatisfiable(header)
    if a == "":  # sufijo: últimos N bytes
        n = int(b)
        if n == 0:
            raise RangeNotSatisfiable(header)
        return ByteRange(max(0, size - n), size - 1)
    start = int(a)
    end = int(b) if b else size - 1
    if start >= size or end < start:
        raise RangeNotSatisfiable(header)
    return ByteRange(start, min(end, size - 1))


AUDIO_MIME = {
    "mp3": "audio/mpeg", "flac": "audio/flac", "wav": "audio/wav", "m4a": "audio/mp4",
    "aac": "audio/aac", "ogg": "audio/ogg", "opus": "audio/ogg",
}
