"""Definición base e interfaz de proveedores modulares de letras."""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import asdict, dataclass

UA = "NezzenMusic/2.0 (individual metadata editor; contact: alex@nezzen.local)"
MAX_CONTENT_BYTES = 128 * 1024


@dataclass
class LyricCandidate:
    title: str
    artist: str
    album: str
    duration: float
    content: str
    source: str  # 'LRCLIB' | 'LyricsPlus' | 'lrc.red' | 'Unison'
    sync_type: str  # 'word' | 'line' | 'plain'
    match_score: int  # 0 a 100
    isrc: str | None = None

    def to_dict(self) -> dict:
        return asdict(self)


class BaseLyricsProvider(ABC):
    """Interfaz abstracta para proveedores de letras en línea."""

    @property
    @abstractmethod
    def name(self) -> str:
        """Nombre identificativo del proveedor."""

    @abstractmethod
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
        """Busca letras en el proveedor y devuelve candidatos."""
