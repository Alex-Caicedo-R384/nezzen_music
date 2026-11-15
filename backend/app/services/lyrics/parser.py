"""Parseo de letras locales; no genera contenido ni accede a la red."""
from __future__ import annotations

import re
from dataclasses import dataclass

MAX_CONTENT_BYTES = 128 * 1024
# Extensión interna: después de una marca temporal, el resto de la línea es
# literal. El serializador también escapa este marcador si pertenece a la letra.
LRC_LITERAL_MARKER = "[nezzen:literal-v1]"
_MAX_LRC_OFFSET_MS = 600000
_MAX_SAFE_TIME_MS = 2**53 - 1
_TIMESTAMP = re.compile(r"\[([0-9]+):([0-5][0-9])(?:\.([0-9]{1,3}))?\]")
_METADATA = re.compile(r"\[([A-Za-z][A-Za-z0-9 _-]*):([^\]\n]*)\]")
_BROKEN_TIMESTAMP = re.compile(r"\[[0-9]+:")
_OFFSET = re.compile(r"[+-]?[0-9]+")
# LRC mejorado (A2): marcas por palabra ``<mm:ss.xx>`` y prefijo de voz ``v1:``.
# Se retiran solo del texto mostrado; ``content`` conserva el original.
_WORD_TIMESTAMP = re.compile(r"<[0-9]+:[0-5][0-9](?:\.[0-9]{1,3})?>")
_VOICE_PREFIX = re.compile(r"v[0-9]{1,2}:\s?")


class LyricsError(ValueError):
    """Contenido de letras presente pero inválido o por encima del límite."""


@dataclass
class LyricWord:
    start_ms: int
    end_ms: int
    text: str


@dataclass
class LyricLine:
    time_ms: int
    text: str
    words: list[LyricWord] | None = None


def _split_words(text: str, line_ms: int) -> tuple[str, list[LyricWord]]:
    """Separa ``<mm:ss.xx>palabra <mm:ss.xx>`` en palabras con inicio y fin.

    Cada fragmento empieza en la marca previa y termina en la siguiente; el
    último sin cierre termina en su propio inicio (el cliente usa la línea
    siguiente). El texto de cada palabra conserva su espacio final.
    """
    words: list[LyricWord] = []
    start = line_ms
    position = 0
    pending: tuple[int, str] | None = None
    for match in _WORD_TIMESTAMP.finditer(text):
        segment = text[position:match.start()]
        stamp = _stamp_ms(match.group(0))
        if segment:
            if pending is None and words and not segment.strip():
                words[-1].text += segment
            else:
                pending = (start, segment)
        if pending is not None:
            words.append(LyricWord(pending[0], stamp, pending[1]))
            pending = None
        start = stamp
        position = match.end()
    tail = text[position:]
    if tail.strip():
        words.append(LyricWord(start, start, tail))
    if words and _VOICE_PREFIX.match(words[0].text):
        words[0].text = _VOICE_PREFIX.sub("", words[0].text, count=1)
    words = [word for word in words if word.text]
    for word in words:
        word.text = re.sub(r"\s+", " ", word.text)
    if words:
        words[0].text = words[0].text.lstrip()
        words[-1].text = words[-1].text.rstrip()
    words = [word for word in words if word.text]
    return "".join(word.text for word in words), words


def _stamp_ms(stamp: str) -> int:
    minutes, rest = stamp[1:-1].split(":")
    seconds, _, fraction = rest.partition(".")
    return int(minutes) * 60000 + int(seconds) * 1000 + int(fraction.ljust(3, "0") or 0)


@dataclass
class ParsedLyrics:
    content: str
    synced: bool
    lines: list[LyricLine]


def _normalize(content: str) -> str:
    if not isinstance(content, str):
        raise LyricsError("Las letras deben ser texto Unicode.")
    if len(content) > MAX_CONTENT_BYTES:
        raise LyricsError("Las letras superan el límite de 128 KiB.")
    try:
        if len(content.encode("utf-8")) > MAX_CONTENT_BYTES:
            raise LyricsError("Las letras superan el límite de 128 KiB.")
    except UnicodeEncodeError:
        raise LyricsError("Las letras contienen texto Unicode inválido.") from None
    content = content.removeprefix("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    if not content.strip():
        raise LyricsError("Las letras están vacías.")
    if "\x00" in content:
        raise LyricsError("Las letras contienen caracteres nulos.")
    return content


def _has_timestamps(content: str) -> bool:
    for line in content.split("\n"):
        position = len(line) - len(line.lstrip(" \t"))
        while True:
            if _TIMESTAMP.match(line, position):
                return True
            metadata = _METADATA.match(line, position)
            if metadata is None:
                break
            position = metadata.end()
    return False


def _parse_lrc(content: str) -> list[LyricLine]:
    lines: list[LyricLine] = []
    offset_ms = 0
    for raw_line in content.split("\n"):
        if not raw_line.strip():
            continue
        position = len(raw_line) - len(raw_line.lstrip(" \t"))
        timestamps: list[int] = []
        metadata_found = False
        while True:
            if timestamps and raw_line.startswith(LRC_LITERAL_MARKER, position):
                position += len(LRC_LITERAL_MARKER)
                break
            timestamp = _TIMESTAMP.match(raw_line, position)
            if timestamp:
                minutes, seconds, fraction = timestamp.groups()
                try:
                    time_ms = int(minutes) * 60000 + int(seconds) * 1000
                except ValueError:
                    raise LyricsError("La marca de tiempo LRC es inválida.") from None
                time_ms += int((fraction or "0").ljust(3, "0"))
                timestamps.append(time_ms)
                position = timestamp.end()
                continue
            # Los metadatos pueden acompañar marcas en la misma línea. Una
            # marca numérica rota nunca se interpreta como otro instante.
            if _BROKEN_TIMESTAMP.match(raw_line, position):
                raise LyricsError("La marca de tiempo LRC es inválida.")
            metadata = _METADATA.match(raw_line, position)
            if metadata is None:
                break
            metadata_found = True
            key, value = metadata.groups()
            if key.casefold() == "offset":
                if not _OFFSET.fullmatch(value.strip()):
                    raise LyricsError("El desfase LRC es inválido.")
                try:
                    offset_ms = int(value)
                except ValueError:
                    raise LyricsError("El desfase LRC es inválido.") from None
                if abs(offset_ms) > _MAX_LRC_OFFSET_MS:
                    raise LyricsError("El desfase LRC supera los 600000 ms.")
            position = metadata.end()
        if timestamps:
            text = raw_line[position:]
            words: list[LyricWord] | None = None
            if _WORD_TIMESTAMP.search(text):
                text, words = _split_words(text, timestamps[0])
            # Con varias marcas de línea, las palabras se desplazan a cada repetición.
            lines.extend(LyricLine(time_ms, text, None if words is None else [
                LyricWord(w.start_ms + time_ms - timestamps[0], w.end_ms + time_ms - timestamps[0], w.text) for w in words
            ]) for time_ms in timestamps)
        elif not metadata_found or raw_line[position:].strip():
            raise LyricsError("La línea LRC no tiene una marca de tiempo válida.")
    if not lines or not any(line.text.strip() for line in lines):
        raise LyricsError("El LRC no contiene letras sincronizadas.")
    # Convención LRC: un offset positivo adelanta la aparición. La corrección
    # local del usuario es independiente y se suma en la capa de reproducción.
    normalized = [LyricLine(line.time_ms - offset_ms, line.text, None if line.words is None else [
        LyricWord(w.start_ms - offset_ms, w.end_ms - offset_ms, w.text) for w in line.words
    ]) for line in lines]
    if any(abs(line.time_ms) > _MAX_SAFE_TIME_MS for line in normalized):
        raise LyricsError("La marca de tiempo LRC supera la precisión entera del reproductor.")
    return sorted(normalized, key=lambda line: line.time_ms)


def parse_lyrics(content: str, format: str = "auto") -> ParsedLyrics:
    """Normaliza texto y, si procede, devuelve marcas LRC con su offset aplicado.

    ``content`` conserva espacios, etiquetas y texto humano; solo se normalizan
    BOM inicial y saltos de línea. Los tiempos negativos se conservan para que
    el consumidor limite a cero únicamente al ejecutar un seek.
    """
    if format not in ("auto", "text", "lrc"):
        raise LyricsError("Formato de letras no compatible.")
    normalized = _normalize(content)
    if format == "text" or (format == "auto" and not _has_timestamps(normalized)):
        return ParsedLyrics(normalized, False, [])
    return ParsedLyrics(normalized, True, _parse_lrc(normalized))
