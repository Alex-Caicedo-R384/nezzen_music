"""Lector de metadatos con Mutagen sobre :class:`RangeFile` (lectura parcial perezosa).

Dónde están los metadatos según el formato (por eso no se asume un prefijo fijo):
- MP3: ID3v2 al inicio (puede incluir portadas grandes, APIC), ID3v1/APE al final; la
  duración sale de la cabecera Xing/VBRI o se estima del primer frame.
- FLAC: bloques METADATA tras ``fLaC`` (STREAMINFO, VORBIS_COMMENT, PICTURE), antes del
  audio; pueden ir precedidos de ID3v2 no estándar.
- M4A/AAC en MP4: átomo ``moov`` (etiquetas ``ilst``, portada ``covr``), al inicio o al
  final del archivo.
- OGG/OPUS: comentarios en el segundo paquete; portada en ``METADATA_BLOCK_PICTURE``
  (base64); la duración exige leer la última página (final del archivo).
- WAV: chunks RIFF ``fmt``/``LIST``/``id3`` en cualquier posición.
- AAC crudo (ADTS): sin etiquetas estándar; solo datos técnicos aproximados.
"""
from __future__ import annotations

import base64
import io
from dataclasses import dataclass

import mutagen
from mutagen.flac import FLAC

from app.services.metadata import TrackMetadata
from app.services.lyrics.embedded import extract_embedded
from app.services.lyrics.parser import LyricsError
from app.services.metadata.range_reader import RangeFetcher, RangeFile, ReadBudgetExceeded


class UnsupportedOrCorrupt(ValueError):
    pass


@dataclass
class ReadResult:
    metadata: TrackMetadata
    artwork: bytes | None
    artwork_mime: str | None
    bytes_fetched: int
    requests: int
    lyrics_content: str | None = None
    lyrics_error: str | None = None
    # La portada existía pero no cabía en el presupuesto: no equivale a «sin portada».
    artwork_skipped: bool = False


def _text(v) -> str | None:  # noqa: ANN001
    if v is None:
        return None
    if isinstance(v, list):
        v = v[0] if v else None
        if v is None:
            return None
    text = getattr(v, "text", None)
    if text is not None:
        v = text[0] if text else None
        if v is None:
            return None
    s = str(v).strip().replace("\x00", "")
    return s or None


def _first(tags, *keys: str) -> str | None:  # noqa: ANN001
    if tags is None:
        return None
    for k in keys:
        try:
            v = tags.get(k)
        except (KeyError, ValueError, TypeError):
            v = None
        t = _text(v)
        if t:
            return t
    return None


def _pair(raw: str | None) -> tuple[int | None, int | None]:
    """'3/12' → (3, 12); '03' → (3, None)."""
    if not raw:
        return None, None
    a, _, b = raw.partition("/")
    num = int(a) if a.strip().isdigit() else None
    tot = int(b) if b.strip().isdigit() else None
    return (num if num else None), (tot if tot else None)


def _int(raw: str | None) -> int | None:
    return int(raw) if raw and raw.strip().isdigit() and int(raw) > 0 else None


def _year(raw: str | None) -> int | None:
    if raw and raw[:4].isdigit() and 1000 <= int(raw[:4]) <= 2999:
        return int(raw[:4])
    return None


def _artwork(audio, tags) -> tuple[bytes | None, str | None]:  # noqa: ANN001
    pictures = getattr(audio, "pictures", None)  # FLAC
    if pictures:
        pic = next((p for p in pictures if p.type == 3), pictures[0])
        return pic.data, pic.mime or None
    if tags is None:
        return None, None
    if hasattr(tags, "getall"):  # ID3
        apic = tags.getall("APIC")
        if apic:
            pic = next((p for p in apic if p.type == 3), apic[0])
            return pic.data, pic.mime or None
    covr = tags.get("covr") if hasattr(tags, "get") else None  # MP4
    if covr:
        img = covr[0]
        mime = "image/png" if getattr(img, "imageformat", None) == 14 else "image/jpeg"
        return bytes(img), mime
    blocks = tags.get("metadata_block_picture") if hasattr(tags, "get") else None  # Ogg
    if blocks:
        from mutagen.flac import Picture

        try:
            pic = Picture(base64.b64decode(blocks[0]))
            return pic.data, pic.mime or None
        except Exception:  # noqa: BLE001
            return None, None
    return None, None


def _numbers(tags) -> tuple[int | None, int | None, int | None, int | None]:  # noqa: ANN001
    if tags is None:
        return None, None, None, None
    trkn = tags.get("trkn") if hasattr(tags, "get") else None  # MP4: [(n, total)]
    if trkn:
        disk = tags.get("disk") or [(None, None)]
        t, tt = trkn[0]
        d, dt = disk[0]
        return t or None, tt or None, d or None, dt or None
    t, tt = _pair(_first(tags, "TRCK", "tracknumber"))
    d, dt = _pair(_first(tags, "TPOS", "discnumber"))
    tt = tt or _int(_first(tags, "tracktotal", "totaltracks"))
    dt = dt or _int(_first(tags, "disctotal", "totaldiscs"))
    return t, tt, d, dt


CODECS = {"MP3": "mp3", "FLAC": "flac", "MP4": "aac/alac", "OggVorbis": "vorbis", "OggOpus": "opus",
          "WAVE": "pcm", "AAC": "aac", "OggFLAC": "flac"}


def parse(audio) -> tuple[TrackMetadata, bytes | None, str | None]:  # noqa: ANN001
    tags = audio.tags
    info = audio.info
    art, mime = _artwork(audio, tags)
    t, tt, d, dt = _numbers(tags)
    codec = CODECS.get(type(audio).__name__)
    if type(audio).__name__ == "MP4":
        codec = getattr(info, "codec", None) or codec
    md = TrackMetadata(
        title=_first(tags, "TIT2", "title", "\xa9nam"),
        artist=_first(tags, "TPE1", "artist", "\xa9ART"),
        album_artist=_first(tags, "TPE2", "albumartist", "album artist", "aART"),
        album=_first(tags, "TALB", "album", "\xa9alb"),
        genre=_first(tags, "TCON", "genre", "\xa9gen"),
        year=_year(_first(tags, "TDRC", "TYER", "date", "year", "\xa9day")),
        duration_ms=int(info.length * 1000) if getattr(info, "length", None) else None,
        bitrate_kbps=int(info.bitrate / 1000) if getattr(info, "bitrate", None) else None,
        sample_rate_hz=getattr(info, "sample_rate", None) or None,
        track_number=t, track_total=tt, disc_number=d, disc_total=dt,
        bits_per_sample=getattr(info, "bits_per_sample", None) or None,
        channels=getattr(info, "channels", None) or None,
        codec=codec,
        has_artwork=art is not None,
    )
    return md, art, mime


_FLAC_KEEP = {0, 4, 6}  # STREAMINFO, VORBIS_COMMENT, PICTURE
_FLAC_MAX_BLOCKS = 128


# Tope de una portada incrustada: el mismo que acepta el almacén de portadas.
ARTWORK_MAX_BYTES = 16 * 1024 * 1024


def _sparse_flac(f: RangeFile, size: int, max_bytes: int, artwork_max: int = ARTWORK_MAX_BYTES) -> tuple[FLAC, bool, int]:
    """Recorre las cabeceras de bloque FLAC y solo descarga STREAMINFO, comentarios y las
    imágenes que caben en el presupuesto. PADDING, SEEKTABLE y portadas gigantes (hay FLAC
    reales con PICTURE de 8–14 MiB delante de unos pocos KiB de etiquetas) se saltan sin
    leerlas. Devuelve el FLAC reconstruido en memoria, si se omitió una portada y el
    desplazamiento del audio.

    Una portada que no cabe en el presupuesto de etiquetas se lee igualmente si no supera
    ``artwork_max``: es una única lectura por rango de ese bloque (unos MiB), no la descarga
    del archivo. Antes se omitía y la canción quedaba sin portada para siempre (FLAC de
    tiendas con portadas de 8–14 MiB). Solo la primera portada grande; las demás se omiten."""
    kept: list[tuple[int, bytes]] = []
    skipped_picture = False
    pos = 4
    for _ in range(_FLAC_MAX_BLOCKS):
        f.seek(pos)
        head = f.read(4)
        if len(head) < 4:
            raise UnsupportedOrCorrupt("Bloques FLAC truncados")
        last, kind, length = head[0] & 0x80, head[0] & 0x7F, int.from_bytes(head[1:4], "big")
        body = pos + 4
        if body + length > size:
            raise UnsupportedOrCorrupt("Bloque FLAC fuera del archivo")
        if kind in _FLAC_KEEP:
            big = kind == 6 and f.bytes_fetched + length > max_bytes
            if big and length <= artwork_max and not any(k == 6 for k, _ in kept):
                f.extend_budget(length)  # presupuesto propio y acotado para la portada
                big = False
            if big:
                skipped_picture = True
            else:
                f.seek(body)
                kept.append((kind, f.read(length)))
        pos = body + length
        if last:
            break
    else:
        raise UnsupportedOrCorrupt("Demasiados bloques FLAC")
    if not kept or kept[0][0] != 0:
        raise UnsupportedOrCorrupt("FLAC sin STREAMINFO")
    out = bytearray(b"fLaC")
    for i, (kind, data) in enumerate(kept):
        out.append(kind | (0x80 if i == len(kept) - 1 else 0))
        out += len(data).to_bytes(3, "big") + data
    return FLAC(io.BytesIO(bytes(out))), skipped_picture, pos


def read_metadata(fetch: RangeFetcher, size: int, max_bytes: int = 8 * 1024 * 1024,
                  filename: str | None = None) -> ReadResult:
    f = RangeFile(fetch, size, max_bytes=max_bytes, name=filename or "range")
    skipped_picture, audio_offset = False, None
    try:
        magic = f.read(4)
        f.seek(0)
        if magic == b"fLaC":
            # Por contenido, no por puntuación: evita empates FLAC/MP4 y portadas enormes.
            audio, skipped_picture, audio_offset = _sparse_flac(f, size, max_bytes)
        else:
            audio = mutagen.File(f)
    except UnsupportedOrCorrupt:
        raise
    except Exception as exc:
        # Mutagen envuelve los errores de E/S: recuperar los nuestros.
        cause: BaseException | None = exc
        while cause is not None:
            if isinstance(cause, ReadBudgetExceeded):
                raise cause from None
            if type(cause).__name__ in ("RangeIgnored", "DriveAuthError", "DriveCancelled", "DrivePermissionError",
                                       "DriveNotFound", "DriveUnavailable", "DriveRateLimited"):
                raise cause from None
            cause = cause.__cause__ or cause.__context__
        raise UnsupportedOrCorrupt(f"{type(exc).__name__}: {exc}"[:300]) from None
    if audio is None:
        raise UnsupportedOrCorrupt("Formato no reconocido o archivo dañado")
    md, art, mime = parse(audio)
    if audio_offset is not None:
        # El FLAC reconstruido no contiene audio: el bitrate medio sale del archivo real.
        from dataclasses import replace

        length = getattr(audio.info, "length", 0) or 0
        md = replace(md, bitrate_kbps=int((size - audio_offset) * 8 / length / 1000) if length else None,
                     has_artwork=md.has_artwork or skipped_picture)
    try:
        lyrics_content, lyrics_error = extract_embedded(audio.tags), None
    except LyricsError:
        lyrics_content, lyrics_error = None, "Las letras incrustadas no tienen un formato válido o superan el límite."
    return ReadResult(md, art, mime, f.bytes_fetched, f.requests, lyrics_content, lyrics_error, skipped_picture)
