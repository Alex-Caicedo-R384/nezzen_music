"""Explicit, bounded public lookups. No user credentials are sent to providers."""
import json
import threading
import time
from urllib.parse import urlparse
from uuid import UUID

import httpx

from app.services.editor.writer import validate_cover

_MB_LOCK = threading.Lock()
_MB_NEXT = 0.0
UA = 'NezzenMusic/2.0 (individual metadata editor)'


def fetch(url: str, params: dict | None = None, limit: int = 2 * 1024 * 1024) -> bytes:
    # Redirects only within the official CAA/Internet Archive infrastructure.
    with httpx.Client(timeout=15, headers={'User-Agent': UA}) as client:
        for _ in range(6):
            parsed = urlparse(url)
            host = parsed.hostname or ''
            if parsed.scheme != 'https' or parsed.username or parsed.port not in (None, 443) or not (
                host in ('musicbrainz.org', 'coverartarchive.org', 'lrclib.net', 'lyricsplus.prjktla.my.id', 'archive.org', 'lrc.red', 'unison.betterlyrics.org') or host.endswith('.archive.org')
            ):
                raise ValueError('Destino del proveedor no permitido.')
            with client.stream('GET', url, params=params) as response:
                if response.is_redirect:
                    url = str(response.url.join(response.headers['location']))
                    params = None
                    continue
                response.raise_for_status()
                result = bytearray()
                for chunk in response.iter_bytes(64 * 1024):
                    if len(result) + len(chunk) > limit:
                        raise ValueError('La respuesta del proveedor supera el límite.')
                    result.extend(chunk)
                return bytes(result)
        raise ValueError('Demasiadas redirecciones del proveedor.')


def musicbrainz(query: str) -> list[dict]:
    global _MB_NEXT
    with _MB_LOCK:
        now = time.monotonic()
        if now < _MB_NEXT:
            raise ValueError('Espera un segundo antes de buscar de nuevo.')
        _MB_NEXT = now + 1.1
    data = json.loads(fetch('https://musicbrainz.org/ws/2/recording', {'query': query, 'fmt': 'json', 'limit': '8'}))
    result = []
    for recording in data.get('recordings', [])[:8]:
        artist = ''.join(a.get('name', '') + a.get('joinphrase', '') for a in recording.get('artist-credit', []) if isinstance(a, dict))
        for release in (recording.get('releases') or [{}])[:3]:
            tags = recording.get('tags') or []
            date = release.get('date') or recording.get('first-release-date') or ''
            result.append({'title': recording.get('title', ''), 'artist': artist, 'album': release.get('title', ''),
                           'year': date[:4] if date[:4].isdigit() else '',
                           'genre': max(tags, key=lambda t: t.get('count', 0)).get('name', '') if tags else '',
                           'release_id': release.get('id'), 'score': recording.get('score', 0)})
    return result


def covers(release_id: str) -> list[dict]:
    release_id = str(UUID(release_id))
    try:
        data = json.loads(fetch(f'https://coverartarchive.org/release/{release_id}'))
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 404:
            return []
        raise
    return [{'release_id': release_id, 'image_id': str(p['id']), 'label': ', '.join(p.get('types', [])) or 'Portada',
             'url': f"/api/editor/cover/{release_id}/{p['id']}"}
            for p in data.get('images', [])[:12] if str(p.get('id', '')).isdigit()]


def cover_bytes(release_id: str, image_id: str) -> bytes:
    release_id = str(UUID(release_id))
    if not image_id.isdigit() or len(image_id) > 24:
        raise ValueError('ID de portada inválido.')
    data = fetch(f'https://coverartarchive.org/release/{release_id}/{image_id}-500.jpg', limit=4 * 1024 * 1024)
    validate_cover(data)
    return data


def lyrics(query: str) -> list[dict]:
    data = json.loads(fetch('https://lrclib.net/api/search', {'q': query}))
    result = []
    for item in data[:12]:
        content = item.get('syncedLyrics') or item.get('plainLyrics')
        if content and len(content.encode()) <= 128 * 1024:
            result.append({'title': item.get('trackName'), 'artist': item.get('artistName'), 'album': item.get('albumName'),
                           'duration': item.get('duration'), 'content': content, 'source': 'LRCLIB'})
    return result


def word_lyrics(title: str, artist: str, album: str, duration: float) -> list[dict]:
    """Convert the documented LyricsPlus V2 timestamps; never estimate word timing."""
    from app.services.lyrics.parser import parse_lyrics
    try:
        data = json.loads(fetch('https://lyricsplus.prjktla.my.id/v2/lyrics/get',
                               {'title': title, 'artist': artist, 'album': album, 'duration': str(duration)}))
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 404:
            return []
        raise
    def stamp(value: object) -> str:
        if not isinstance(value, (float, int)) or not 0 <= value < 6_000_000:
            raise ValueError('El proveedor devolvió tiempos inválidos.')
        ms = round(value)
        return f'{ms // 60000:02}:{ms // 1000 % 60:02}.{ms % 1000:03}'
    def clean(text: str) -> str:
        # Provider text cannot introduce LRC directives or additional timing marks.
        return text.replace('\n', ' ').replace('\r', ' ').replace('[', '（').replace(']', '）').replace('<', '‹').replace('>', '›')
    output = []
    for line in data.get('lyrics', [])[:2000]:
        text = f"[{stamp(line['time'])}]"
        words = line.get('syllabus') or []
        if words:
            for word in words:
                start, length = word['time'], word['duration']
                if not isinstance(length, (int, float)) or length < 0:
                    raise ValueError('Duración de palabra inválida.')
                text += f"<{stamp(start)}>{clean(word['text'])}<{stamp(start + length)}>"
        else:
            text += clean(line.get('text', ''))
        output.append(text)
    if not output:
        return []
    content = '\n'.join(output)
    parse_lyrics(content)
    metadata = data.get('metadata') or {}
    return [{'title': metadata.get('title') or title, 'artist': metadata.get('artist') or artist,
             'album': metadata.get('album') or album, 'duration': duration, 'content': content, 'source': 'LyricsPlus'}]
