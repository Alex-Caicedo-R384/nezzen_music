"""Contratos para el enriquecimiento controlado (Entrega C). Aún no se leen etiquetas.

El descubrimiento rápido deja ``enrichment_state='pending'`` y el título provisional
(nombre de archivo sin extensión). Nunca se deduce el artista a partir del nombre.
"""
from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Protocol


class EnrichmentState(StrEnum):
    PENDING = "pending"
    ENRICHED = "enriched"
    ERROR = "error"
    NEEDS_AUTHORIZATION = "needs_authorization"  # requiere leer más de lo permitido
    PROVISIONAL = "provisional"  # legado Entrega A


@dataclass(frozen=True)
class TrackMetadata:
    title: str | None = None
    artist: str | None = None
    album_artist: str | None = None
    album: str | None = None
    genre: str | None = None
    year: int | None = None
    duration_ms: int | None = None
    bitrate_kbps: int | None = None
    sample_rate_hz: int | None = None
    track_number: int | None = None
    track_total: int | None = None
    disc_number: int | None = None
    disc_total: int | None = None
    bits_per_sample: int | None = None
    channels: int | None = None
    codec: str | None = None
    has_artwork: bool | None = None


class MetadataReader(Protocol):
    """Implementación prevista en Entrega C con Mutagen (solo lectura). Debe ser invocada
    explícitamente y nunca durante el descubrimiento rápido."""

    def read(self, path: str) -> TrackMetadata: ...
