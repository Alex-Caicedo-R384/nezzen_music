import unicodedata


def normalize_search(text: str) -> str:
    """Minúsculas y sin diacríticos: 'Música' → 'musica'."""
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c))


def build_search_text(*parts: str | None) -> str:
    return normalize_search(" ".join(p for p in parts if p))
