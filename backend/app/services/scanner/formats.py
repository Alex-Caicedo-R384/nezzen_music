"""Clasificación de archivos de audio por metadatos de Drive (sin descargar contenido).

La extensión manda; el MIME type solo se usa como respaldo si el nombre no tiene
extensión, porque Drive a menudo reporta ``application/octet-stream`` o MIME genéricos.
"""
SUPPORTED_EXTENSIONS = frozenset({"mp3", "flac", "wav", "m4a", "aac", "ogg", "opus"})

MIME_FALLBACK = {
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/flac": "flac",
    "audio/x-flac": "flac",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/aac": "aac",
    "audio/ogg": "ogg",
    "audio/opus": "opus",
}


def audio_extension(name: str, file_extension: str | None, mime_type: str) -> str | None:
    if mime_type.startswith("application/vnd.google-apps."):
        return None  # carpetas, accesos directos, documentos de Google
    ext = (file_extension or "").lower()
    if not ext:
        dot = name.rfind(".")
        ext = name[dot + 1 :].lower() if dot > 0 else ""
    if ext:
        return ext if ext in SUPPORTED_EXTENSIONS else None
    return MIME_FALLBACK.get(mime_type.lower())


def stem(filename: str) -> str:
    dot = filename.rfind(".")
    return filename[:dot] if dot > 0 else filename
