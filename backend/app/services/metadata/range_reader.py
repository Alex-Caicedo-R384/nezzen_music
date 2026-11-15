"""Lectura perezosa por rangos HTTP para extraer metadatos sin descargar archivos completos.

``RangeFile`` es un objeto tipo archivo de solo lectura: Mutagen hace ``seek``/``read`` y
solo se piden a Drive los bloques tocados (con caché por bloque). Así un MP3 con ID3v2 al
inicio o un FLAC con bloques METADATA se leen con unos pocos KiB/MiB. No se asume que
siempre basten los primeros bytes: ID3v1/APE están al final, en MP4 el átomo ``moov``
puede estar al final, y las portadas grandes amplían el rango necesario. ``max_bytes``
corta la lectura si un archivo exigiera demasiado (se registra como error controlado).
"""
from __future__ import annotations

import io
from collections.abc import Callable

RangeFetcher = Callable[[int, int], bytes]  # (inicio, fin inclusivo) -> bytes


class ReadBudgetExceeded(IOError):
    pass


class RangeFile(io.RawIOBase):
    def __init__(self, fetch: RangeFetcher, size: int, block_size: int = 64 * 1024, max_bytes: int = 8 * 1024 * 1024,
                 name: str = "range") -> None:
        self._fetch = fetch
        self._size = size
        self._block = block_size
        self._max = max_bytes
        self._pos = 0
        self._cache: dict[int, bytes] = {}
        self.bytes_fetched = 0
        self.requests = 0
        # Mutagen puntúa formatos también por extensión: con el nombre real un FLAC cuyos
        # comentarios mencionan «mp41» no empata con MP4.
        self.name = name

    def extend_budget(self, extra: int) -> None:
        """Amplía el presupuesto para una lectura concreta y acotada (p. ej. la portada de un
        FLAC): solo se descargan esos bytes por rango, nunca el resto del archivo."""
        self._max += max(0, extra)

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self._pos

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        base = {io.SEEK_SET: 0, io.SEEK_CUR: self._pos, io.SEEK_END: self._size}[whence]
        self._pos = max(0, base + offset)
        return self._pos

    def _fetch_run(self, first: int, last: int) -> None:
        """Pide los bloques ``first..last`` (todos ausentes) en una sola petición Range.
        La latencia de Drive (~0,5–1 s por petición) domina sobre el ancho de banda: una
        portada ID3 de 1,5 MiB eran 24 peticiones seguidas; ahora es una."""
        start = first * self._block
        end = min(self._size, (last + 1) * self._block) - 1
        if self.bytes_fetched + (end - start + 1) > self._max:
            raise ReadBudgetExceeded(f"Se superó el presupuesto de lectura ({self._max} bytes)")
        data = self._fetch(start, end)
        self.requests += 1
        self.bytes_fetched += len(data)
        for idx in range(first, last + 1):
            off = (idx - first) * self._block
            self._cache[idx] = data[off : off + self._block]

    def _ensure(self, first: int, last: int) -> None:
        idx = first
        while idx <= last:
            if idx in self._cache:
                idx += 1
                continue
            run_end = idx
            while run_end + 1 <= last and run_end + 1 not in self._cache:
                run_end += 1
            self._fetch_run(idx, run_end)
            idx = run_end + 1

    def _get_block(self, idx: int) -> bytes:
        if idx not in self._cache:
            self._fetch_run(idx, idx)
        return self._cache[idx]

    def read(self, n: int = -1) -> bytes:
        if self._pos >= self._size:
            return b""
        end = self._size if n is None or n < 0 else min(self._size, self._pos + n)
        out = bytearray()
        self._ensure(self._pos // self._block, (end - 1) // self._block)
        while self._pos < end:
            idx, off = divmod(self._pos, self._block)
            chunk = self._get_block(idx)[off : off + (end - self._pos)]
            if not chunk:
                break
            out += chunk
            self._pos += len(chunk)
        return bytes(out)

    def readinto(self, b) -> int:  # noqa: ANN001
        data = self.read(len(b))
        b[: len(data)] = data
        return len(data)
