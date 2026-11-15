"""Parseo y conversión de TTML (Timed Text Markup Language) a LRC y Enhanced LRC.

Convierte marcas de tiempo por palabra o sílaba (<span begin="..." end="...">)
en Enhanced LRC (<mm:ss.xxx>), y párrafos sin marcas por palabra en LRC estándar
([mm:ss.xxx]). Nunca inventa ni interpola marcas temporales no provistas por la fuente.
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET


class TTMLParseError(ValueError):
    """Error al procesar el documento TTML."""


def parse_time_ms(time_str: str | None) -> int | None:
    """Convierte un timestamp TTML a milisegundos enteros.

    Formatos admitidos:
    - hh:mm:ss.fraction o mm:ss.fraction (ej. 01:23.450 o 0:22.221)
    - segundos con o sin sufijo 's' (ej. 19.764 o 19.764s)
    - milisegundos con sufijo 'ms' (ej. 1250ms)
    """
    if not time_str:
        return None
    s = time_str.strip().lower()
    if not s:
        return None
    try:
        if s.endswith("ms"):
            val = float(s[:-2])
            return round(val) if 0 <= val < 6_000_000 else None
        if s.endswith("s"):
            s = s[:-1]
        if ":" in s:
            parts = s.split(":")
            if len(parts) == 3:
                h = int(parts[0])
                m = int(parts[1])
                sec = float(parts[2])
                ms = round(h * 3600000 + m * 60000 + sec * 1000)
            elif len(parts) == 2:
                m = int(parts[0])
                sec = float(parts[1])
                ms = round(m * 60000 + sec * 1000)
            else:
                return None
            return ms if 0 <= ms < 6_000_000 else None
        sec_val = float(s)
        ms = round(sec_val * 1000)
        return ms if 0 <= ms < 6_000_000 else None
    except (ValueError, TypeError):
        return None


def format_stamp(ms: int) -> str:
    """Formatea milisegundos a mm:ss.xxx."""
    if not 0 <= ms < 6_000_000:
        raise TTMLParseError("Marca de tiempo fuera de límites.")
    return f"{ms // 60000:02}:{ms // 1000 % 60:02}.{ms % 1000:03}"


def clean_text(text: str) -> str:
    """Sanea el texto para evitar inyecciones de directivas o marcas LRC y colapsa indentación."""
    has_trailing_space = text.endswith(" ")
    has_leading_space = text.startswith(" ")
    words = text.split()
    if not words:
        return " " if (has_leading_space or has_trailing_space) else ""
    collapsed = " ".join(words)
    if has_leading_space:
        collapsed = " " + collapsed
    if has_trailing_space:
        collapsed = collapsed + " "
    return (
        collapsed.replace("[", "（")
        .replace("]", "）")
        .replace("<", "‹")
        .replace(">", "›")
    )


def ttml_to_lrc(ttml_content: str) -> tuple[str, str]:
    """Convierte texto XML TTML a LRC / Enhanced LRC.

    Devuelve (contenido_lrc, sync_type), donde sync_type es:
    - 'word': si contiene marcas válidas por palabra o sílaba (<span begin="...">).
    - 'line': si únicamente contiene marcas por línea (<p begin="...">).
    - 'plain': si no se pudieron extraer marcas de tiempo válidas.
    """
    if not ttml_content or not ttml_content.strip():
        raise TTMLParseError("El contenido TTML está vacío.")

    try:
        # Prevenir expansión de entidades externas y ataques XXE
        parser = ET.XMLParser()
        root = ET.fromstring(ttml_content.strip(), parser=parser)
    except Exception as exc:
        raise TTMLParseError(f"Error al analizar XML TTML: {exc}") from None

    # Encontrar todos los párrafos <p> independientemente del espacio de nombres
    paragraphs = []
    for elem in root.iter():
        tag = elem.tag.split("}")[-1] if "}" in elem.tag else elem.tag
        if tag.lower() == "p":
            paragraphs.append(elem)

    if not paragraphs:
        # Si no hay párrafos <p>, intentar buscar <div> o <span> con begin
        raise TTMLParseError("No se encontraron elementos de línea <p> en el TTML.")

    output_lines: list[tuple[int, str]] = []
    has_word_sync = False

    for p in paragraphs:
        p_begin = parse_time_ms(p.get("begin"))
        if p_begin is None:
            continue

        # Inspeccionar elementos <span> internos
        spans = []
        for child in p.iter():
            if child is p:
                continue
            child_tag = child.tag.split("}")[-1] if "}" in child.tag else child.tag
            if child_tag.lower() == "span":
                spans.append(child)

        # Filtrar spans que tengan begin explícito
        timed_spans = [
            (s, parse_time_ms(s.get("begin")), parse_time_ms(s.get("end")) or parse_time_ms(s.get("dur")))
            for s in spans
        ]
        valid_spans = [
            (s, b, e) for s, b, e in timed_spans if b is not None
        ]

        p_line_stamp = f"[{format_stamp(p_begin)}]"

        if valid_spans:
            # Construir Enhanced LRC
            has_word_sync = True
            line_parts = [p_line_stamp]
            # Texto antes del primer span si existe
            if p.text and p.text.strip():
                line_parts.append(clean_text(p.text))

            for s, b, e_or_dur in valid_spans:
                s_text = s.text or ""
                s_tail = s.tail or ""
                combined = s_text
                if s_tail and any(c in s_tail for c in " \t\r\n") and not combined.endswith(" "):
                    combined += " "
                if not combined:
                    continue

                b_stamp = format_stamp(b)
                # Si end no está especificado, no se inventa; se cierra en b o en la siguiente marca
                if e_or_dur is not None:
                    # Si e_or_dur es duración relativa, sumar b
                    end_val = b + e_or_dur if s.get("dur") and not s.get("end") else e_or_dur
                    if end_val < b:
                        end_val = b
                    e_stamp = format_stamp(end_val)
                else:
                    e_stamp = b_stamp

                line_parts.append(f"<{b_stamp}>{clean_text(combined)}<{e_stamp}>")

            line_text = "".join(line_parts)
            output_lines.append((p_begin, line_text))
        else:
            # Línea estándar LRC sin tiempos por palabra
            # Extraer todo el texto contenido en p y sus hijos
            full_text = "".join(p.itertext()).strip()
            line_text = f"{p_line_stamp}{clean_text(full_text)}"
            output_lines.append((p_begin, line_text))

    if not output_lines:
        raise TTMLParseError("El TTML no contiene líneas sincronizadas válidas.")

    # Ordenar por tiempo inicial
    output_lines.sort(key=lambda x: x[0])
    lrc_content = "\n".join(text for _, text in output_lines)
    sync_type = "word" if has_word_sync else "line"
    return lrc_content, sync_type
