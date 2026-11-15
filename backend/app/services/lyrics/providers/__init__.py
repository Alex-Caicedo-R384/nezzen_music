"""Sistema modular de proveedores de letras para Nezzen Music."""
from app.services.lyrics.providers.aggregator import (
    LyricsAggregator,
    get_default_aggregator,
)
from app.services.lyrics.providers.base import (
    BaseLyricsProvider,
    LyricCandidate,
)

__all__ = [
    "BaseLyricsProvider",
    "LyricCandidate",
    "LyricsAggregator",
    "get_default_aggregator",
]
