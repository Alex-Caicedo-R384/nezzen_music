"""Huella compartida por cachés de metadatos y letras."""
from datetime import datetime

from app.models import Track


def fingerprint_values(md5: str | None, size: int | None, modified: datetime | None) -> str:
    if md5:
        return f"md5:{md5}"
    timestamp = modified.isoformat() if modified else ""
    return f"stat:{size}:{timestamp}"


def fingerprint(track: Track) -> str:
    return fingerprint_values(track.md5_checksum, track.size_bytes, track.modified_utc)
