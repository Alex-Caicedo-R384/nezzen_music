"""Lectura de etiquetas de letras ya cargadas por Mutagen, sin E/S adicional."""
from __future__ import annotations

from collections.abc import Iterator

from mutagen.apev2 import APETextValue

from app.services.lyrics.parser import LRC_LITERAL_MARKER, MAX_CONTENT_BYTES, LyricsError, parse_lyrics


def _texts(value: object) -> Iterator[object]:
    if isinstance(value, APETextValue):
        yield from value
    elif isinstance(value, (list, tuple)):
        yield from value
    else:
        yield value


def _empty(value: object) -> bool:
    return value is None or (isinstance(value, str) and not value.removeprefix("\ufeff").strip())


def _sylt_content(frame: object) -> str | None:
    pairs = getattr(frame, "text", None)
    if not pairs:
        return None
    if not isinstance(pairs, (list, tuple)):
        raise LyricsError("La transcripción SYLT es inválida.")
    output: list[str] = []
    size = 0
    has_text = False
    for pair in pairs:
        if not isinstance(pair, (list, tuple)) or len(pair) != 2:
            raise LyricsError("La transcripción SYLT es inválida.")
        text, time_ms = pair
        if not isinstance(text, str) or type(time_ms) is not int or not 0 <= time_ms <= 0xFFFFFFFF:
            raise LyricsError("La marca de tiempo SYLT es inválida.")
        has_text = has_text or bool(text.removeprefix("\ufeff").strip())
        text = text.removeprefix("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
        minutes, rest = divmod(time_ms, 60000)
        seconds, milliseconds = divmod(rest, 1000)
        for line in text.split("\n"):
            if line.startswith("["):
                line = LRC_LITERAL_MARKER + line
            part = f"[{minutes:02d}:{seconds:02d}.{milliseconds:03d}]{line}"
            try:
                size += len(part.encode("utf-8")) + bool(output)
            except UnicodeEncodeError:
                raise LyricsError("Las letras SYLT contienen Unicode inválido.") from None
            if size > MAX_CONTENT_BYTES:
                raise LyricsError("Las letras SYLT superan el límite de 128 KiB.")
            output.append(part)
    if not has_text:
        return None
    return parse_lyrics("\n".join(output), format="lrc").content


def extract_embedded(tags: object) -> str | None:
    """Extrae la primera letra válida; SYLT en milisegundos precede a USLT.

    SYLT con formato 1 (frames MPEG) o tipo distinto de letras no es una fuente
    compatible. Candidatos vacíos son ausencia; si todos los candidatos presentes
    son inválidos se eleva ``LyricsError`` para que el llamador registre el error
    sin perder el resto de metadatos. Nunca se trunca ni se convierte binario.
    """
    if tags is None:
        return None
    error: LyricsError | None = None
    getall = getattr(tags, "getall", None)
    if callable(getall):
        for frame in getall("SYLT"):
            if getattr(frame, "format", None) != 2 or getattr(frame, "type", None) != 1:
                continue
            try:
                content = _sylt_content(frame)
                if content is not None:
                    return content
            except LyricsError as exc:
                error = exc
        for frame in getall("USLT"):
            value = getattr(frame, "text", None)
            if _empty(value):
                continue
            try:
                return parse_lyrics(value).content
            except LyricsError as exc:
                error = exc
    keys = getattr(tags, "keys", None)
    get = getattr(tags, "get", None)
    if callable(keys) and callable(get):
        # Vorbis y APE son insensibles a mayúsculas; también se admite un mapping
        # sintético sin coercionar valores binarios a cadenas que parezcan letras.
        available = list(keys())
        for desired in ("lyrics", "unsyncedlyrics", "\xa9lyr", "WM/Lyrics"):
            for key in available:
                if not isinstance(key, str) or key.casefold() != desired.casefold():
                    continue
                for value in _texts(get(key)):
                    value = getattr(value, "value", value)
                    if _empty(value):
                        continue
                    try:
                        return parse_lyrics(value).content
                    except LyricsError as exc:
                        error = exc
    if error is not None:
        raise error
    return None
