"""Selective edits on a disposable file, never on a playback stream."""
from pathlib import Path
import io

from mutagen.flac import FLAC, Picture
from mutagen.id3 import APIC, ID3, ID3NoHeaderError, TALB, TCON, TDRC, TIT2, TPE1, TYER, USLT
from mutagen.mp3 import MP3
from PIL import Image

FIELDS = {'title', 'artist', 'album', 'genre', 'year', 'lyrics'}
MAX_TAG_BYTES = 16 * 1024 * 1024


def validate_cover(data: bytes) -> str:
    if len(data) > 4 * 1024 * 1024:
        raise ValueError('La portada supera 4 MiB.')
    with Image.open(io.BytesIO(data)) as image:
        if image.format not in ('JPEG', 'PNG') or image.width * image.height > 4_000_000:
            raise ValueError('Usa una portada PNG/JPEG de hasta 4 megapíxeles.')
        mime = 'image/png' if image.format == 'PNG' else 'image/jpeg'
        image.verify()
    return mime


def _budget(path: Path) -> None:
    with path.open('rb') as f:
        header = f.read(10)
        if header[:3] == b'ID3':
            size = sum((b & 127) << (7 * (3 - i)) for i, b in enumerate(header[6:10]))
            if size > MAX_TAG_BYTES:
                raise ValueError('Las etiquetas superan el límite seguro de 16 MiB.')
            f.seek(size + 10)
        else:
            f.seek(0)
        if f.read(4) == b'fLaC':
            total = 0
            while True:
                block = f.read(4)
                if len(block) != 4:
                    raise ValueError('FLAC incompleto.')
                size = int.from_bytes(block[1:], 'big')
                total += size
                if total > MAX_TAG_BYTES:
                    raise ValueError('Las etiquetas superan el límite seguro de 16 MiB.')
                f.seek(size, 1)
                if block[0] & 128:
                    break


def write_tags(path: Path, changes: dict[str, str], cover: bytes | None) -> None:
    if not set(changes) <= FIELDS:
        raise ValueError('Etiqueta no admitida.')
    mime = validate_cover(cover) if cover is not None else None
    _budget(path)
    if path.suffix.lower() == '.flac':
        audio = FLAC(path)
        for key, value in changes.items():
            if key == 'year':
                previous = (audio.get('date') or [''])[0]
                audio['date'] = [value + (previous[4:] if previous[:4].isdigit() else '')]
            else:
                audio[key] = [value]
        if cover is not None:
            others = [p for p in audio.pictures if p.type != 3]
            audio.clear_pictures()
            for p in others:
                audio.add_picture(p)
            p = Picture()
            p.type, p.mime, p.desc, p.data = 3, mime, 'Front cover', cover
            audio.add_picture(p)
        audio.save()
    elif path.suffix.lower() == '.mp3':
        MP3(path)  # verify actual MPEG audio before editing
        try:
            tags = ID3(path, translate=False)
        except ID3NoHeaderError:
            tags = ID3()
        version = tags.version[1]
        if version not in (3, 4):
            raise ValueError('ID3v2.2 requiere conversión previa; no se modificó el original.')
        frames = {'title': TIT2, 'artist': TPE1, 'album': TALB, 'genre': TCON, 'year': TYER if version == 3 else TDRC}
        # Retain the legacy ID3v1 trailer byte-for-byte, including unknown padding.
        with path.open('rb') as f:
            f.seek(-128, 2)
            legacy = f.read(128)
        for key, value in changes.items():
            if key == 'lyrics':
                # Lyrics are a selected category: stale SYLT must not override new LRC.
                tags.delall('SYLT')
                tags.delall('USLT')
                tags.add(USLT(encoding=1 if version == 3 else 3, lang='xxx', desc='', text=value))
            else:
                frame = frames[key]
                if key == 'year' and version == 4 and tags.get('TDRC'):
                    previous = str(tags['TDRC'])
                    value += previous[4:] if previous[:4].isdigit() else ''
                tags.setall(frame.__name__, [frame(encoding=1 if version == 3 else 3, text=value)])
        if cover is not None:
            other = [p for p in tags.getall('APIC') if p.type != 3]
            # APIC identity is description: avoid replacing a back cover with same description.
            desc = 'Nezzen front'
            while any(p.desc == desc for p in other):
                desc += ' '
            tags.setall('APIC', [*other, APIC(encoding=3, mime=mime, type=3, desc=desc, data=cover)])
        tags.save(path, v2_version=version, v1=0)
        if legacy[:3] == b'TAG':
            with path.open('ab') as f:
                f.write(legacy)
    else:
        _write_other_lyrics(path, changes, cover)


LYRICS_FORMATS = {'mp3', 'flac', 'm4a', 'mp4', 'ogg', 'opus', 'wav', 'wma'}
AUDIO_MIME = {'mp3': 'audio/mpeg', 'flac': 'audio/flac', 'm4a': 'audio/mp4',
              'mp4': 'audio/mp4', 'ogg': 'audio/ogg', 'opus': 'audio/ogg',
              'wav': 'audio/wav', 'wma': 'audio/x-ms-wma'}


def _write_other_lyrics(path: Path, changes: dict[str, str], cover: bytes | None) -> None:
    from mutagen import File
    from mutagen.mp4 import MP4
    from mutagen.oggvorbis import OggVorbis
    from mutagen.oggopus import OggOpus
    from mutagen.oggflac import OggFLAC
    from mutagen.wave import WAVE
    from mutagen.asf import ASF

    if path.suffix.lower().lstrip('.') not in LYRICS_FORMATS:
        raise ValueError('Este formato no admite escritura de letras segura. AAC sin contenedor requiere una conversión explícita a M4A.')
    if set(changes) != {'lyrics'} or cover is not None:
        raise ValueError('En este formato se pueden editar las letras; las demás etiquetas no se modifican.')
    audio = File(path, easy=False)
    allowed = {'.m4a': (MP4,), '.mp4': (MP4,), '.ogg': (OggVorbis, OggOpus, OggFLAC),
               '.opus': (OggOpus,), '.wav': (WAVE,), '.wma': (ASF,)}
    if not isinstance(audio, allowed.get(path.suffix.lower(), ())):
        raise ValueError('El contenido del archivo no corresponde al formato anunciado.')
    if audio.tags is None:
        audio.add_tags()
    text = changes['lyrics']
    if isinstance(audio, MP4):
        audio.tags['\xa9lyr'] = [text]
    elif isinstance(audio, WAVE):
        version = audio.tags.version[1]
        if version not in (3, 4):
            raise ValueError('ID3v2.2 requiere conversión previa.')
        audio.tags.delall('USLT')
        audio.tags.delall('SYLT')
        audio.tags.add(USLT(encoding=1 if version == 3 else 3, lang='xxx', desc='', text=text))
        audio.save(v2_version=version)
        return
    elif isinstance(audio, ASF):
        if 'WM/Lyrics_Synchronised' in audio.tags:
            del audio.tags['WM/Lyrics_Synchronised']
        audio.tags['WM/Lyrics'] = [text]
    else:
        if 'unsyncedlyrics' in audio.tags:
            del audio.tags['unsyncedlyrics']
        audio.tags['lyrics'] = [text]
    audio.save()
