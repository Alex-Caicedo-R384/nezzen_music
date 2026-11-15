"""Caché de portadas incrustadas.

- Direccionada por contenido: ``<cache>/artwork/<account_id>/<aa>/<sha256>-<size>.webp``.
  Las pistas de un mismo álbum comparten archivo; cuentas distintas nunca comparten
  directorio (aislamiento).
- Invalidación: al re-enriquecer una canción modificada cambia su ``artwork_hash``;
  :meth:`gc` borra las imágenes que ya no referencia ninguna canción de la cuenta.
- Pillow valida la imagen (protección contra bombas de descompresión) y genera WebP.
"""
from __future__ import annotations

import hashlib
import io
import os
import re
import tempfile
from pathlib import Path

from PIL import Image, UnidentifiedImageError

Image.MAX_IMAGE_PIXELS = 40_000_000  # ~6300x6300; más grande se rechaza
# xl: Modo Cine y reproductor expandido en pantallas grandes / HiDPI (antes se ampliaba la
# de 640 px y se veía borrosa).
SIZES = {"thumb": 96, "large": 640, "xl": 1600}
QUALITY = {"thumb": 82, "large": 86, "xl": 90}
MAX_INPUT_BYTES = 16 * 1024 * 1024
_SAFE = re.compile(r"^[0-9a-f-]{36}$")
_HASH = re.compile(r"^[0-9a-f]{64}$")


class InvalidArtwork(ValueError):
    pass


class ArtworkCache:
    def __init__(self, root: Path) -> None:
        self.root = root / "artwork"

    def _dir(self, account_id: str) -> Path:
        if not _SAFE.match(account_id):
            raise ValueError("ID de cuenta inválido")
        return self.root / account_id

    def path(self, account_id: str, digest: str, size: str) -> Path:
        if not _HASH.match(digest) or size not in SIZES:
            raise ValueError("Parámetros de portada inválidos")
        return self._dir(account_id) / digest[:2] / f"{digest}-{size}.webp"

    def store(self, account_id: str, data: bytes) -> str:
        """Valida, genera miniaturas y devuelve el sha256 de la imagen original."""
        if not data or len(data) > MAX_INPUT_BYTES:
            raise InvalidArtwork("Imagen vacía o demasiado grande")
        digest = hashlib.sha256(data).hexdigest()
        missing = [s for s in SIZES if not self.path(account_id, digest, s).is_file()]
        if not missing:
            return digest  # ya en caché (otra pista del mismo álbum)
        try:
            with Image.open(io.BytesIO(data)) as probe:
                probe.verify()
            img = Image.open(io.BytesIO(data))
            img.load()
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError, SyntaxError) as exc:
            raise InvalidArtwork(f"Imagen no válida: {type(exc).__name__}") from exc
        img = img.convert("RGBA") if img.mode in ("P", "LA", "RGBA") else img.convert("RGB")
        for name, px in SIZES.items():
            if name not in missing:
                continue
            out = self.path(account_id, digest, name)
            out.parent.mkdir(parents=True, exist_ok=True)
            copy = img.copy()
            copy.thumbnail((px, px), Image.Resampling.LANCZOS)
            fd, tmp = tempfile.mkstemp(dir=out.parent, suffix=".tmp")
            with os.fdopen(fd, "wb") as fh:
                copy.save(fh, "WEBP", quality=QUALITY[name], method=4)
            os.replace(tmp, out)
        return digest

    def gc(self, account_id: str, referenced: set[str]) -> int:
        """Elimina portadas no referenciadas. Devuelve cuántos archivos borró."""
        base = self._dir(account_id)
        if not base.is_dir():
            return 0
        removed = 0
        for f in base.glob("*/*.webp"):
            digest = f.name.split("-")[0]
            if digest not in referenced:
                f.unlink(missing_ok=True)
                removed += 1
        return removed

    def drop_account(self, account_id: str) -> None:
        import shutil

        shutil.rmtree(self._dir(account_id), ignore_errors=True)
