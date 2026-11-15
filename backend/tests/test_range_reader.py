"""Lecturas parciales por rango: Mutagen solo pide los bloques que necesita."""
import struct

from mutagen.flac import FLAC, Picture
from mutagen.id3 import APIC, ID3, TALB, TCON, TDRC, TIT2, TPE1

from app.services.metadata.reader import read_metadata


def _mp3_bytes(tmp_path, frames=3000, cover=b"\x89PNG" + b"0" * 2000):
    # Cabecera MPEG-1 Layer III, 128 kbps, 44.1 kHz → 417 bytes por frame.
    frame = b"\xff\xfb\x90\x64" + b"\x00" * 413
    p = tmp_path / "t.mp3"
    p.write_bytes(frame * frames)
    tags = ID3()
    for t in (TIT2(encoding=3, text="Título"), TPE1(encoding=3, text="Artista"), TALB(encoding=3, text="Álbum"),
              TCON(encoding=3, text="Rock"), TDRC(encoding=3, text="1999"), APIC(encoding=3, mime="image/png", type=3, data=cover)):
        tags.add(t)
    tags.save(p)
    return p.read_bytes()


def _flac_bytes(tmp_path, audio_bytes=2_000_000):
    # STREAMINFO mínimo: 44100 Hz, 2 canales, 16 bits, 441000 muestras (10 s).
    si = struct.pack(">HH", 4096, 4096) + b"\x00\x00\x00" + b"\x00\x00\x00"
    sr, ch, bps, total = 44100, 2, 16, 441000
    packed = (sr << 44) | ((ch - 1) << 41) | ((bps - 1) << 36) | total
    si += packed.to_bytes(8, "big") + b"\x00" * 16
    data = b"fLaC" + bytes([0x80]) + len(si).to_bytes(3, "big") + si + b"\xff\xf8" + b"\x00" * audio_bytes
    p = tmp_path / "t.flac"
    p.write_bytes(data)
    f = FLAC(p)
    f["title"], f["artist"], f["album"], f["date"], f["genre"] = "Canción", "Intérprete", "Disco", "2001-05-01", "Jazz"
    pic = Picture()
    pic.type, pic.mime, pic.data = 3, "image/jpeg", b"\xff\xd8" + b"1" * 5000
    f.add_picture(pic)
    f.save()
    return p.read_bytes()


def _fetcher(data, log):
    def fetch(a, b):
        log.append((a, b))
        return data[a : b + 1]

    return fetch


def test_mp3_tags_and_cover_from_partial_reads(tmp_path):
    data = _mp3_bytes(tmp_path)
    log = []
    r = read_metadata(_fetcher(data, log), len(data))
    m = r.metadata
    assert (m.title, m.artist, m.album, m.genre, m.year) == ("Título", "Artista", "Álbum", "Rock", 1999)
    assert m.bitrate_kbps == 128 and m.sample_rate_hz == 44100 and m.duration_ms and m.duration_ms > 20_000
    assert r.artwork and r.artwork.startswith(b"\x89PNG")
    assert r.bytes_fetched < len(data) / 2, (r.bytes_fetched, len(data))


def test_flac_tags_and_cover_from_partial_reads(tmp_path):
    data = _flac_bytes(tmp_path)
    log = []
    r = read_metadata(_fetcher(data, log), len(data))
    m = r.metadata
    assert (m.title, m.artist, m.album, m.year, m.genre) == ("Canción", "Intérprete", "Disco", 2001, "Jazz")
    assert m.duration_ms == 10_000 and m.sample_rate_hz == 44100
    assert r.artwork and r.artwork.startswith(b"\xff\xd8")
    assert r.bytes_fetched < len(data) / 10, (r.bytes_fetched, len(data))


def test_read_budget_is_enforced(tmp_path):
    import pytest

    from app.services.metadata.range_reader import ReadBudgetExceeded

    data = _mp3_bytes(tmp_path, cover=b"\x89PNG" + b"0" * 300_000)
    with pytest.raises(ReadBudgetExceeded):
        read_metadata(_fetcher(data, []), len(data), max_bytes=128 * 1024)


# --- Regresiones E3: latencia, empates de formato y portadas FLAC gigantes ---

def _flac_with_blocks(tmp_path, picture_size, picture_first=True, vendor_text=None):
    data = _flac_bytes(tmp_path)
    f = FLAC(tmp_path / "t.flac")
    f.clear_pictures()
    if vendor_text:
        f["comment"] = vendor_text
    pic = Picture()
    pic.type, pic.mime, pic.data = 3, "image/jpeg", b"\xff\xd8" + b"2" * picture_size
    f.add_picture(pic)
    f.save(padding=lambda info: 0)
    raw = (tmp_path / "t.flac").read_bytes()
    if not picture_first:
        return raw
    # Reordenar: STREAMINFO, PICTURE, resto (como los FLAC reales observados).
    pos, blocks = 4, []
    while True:
        last, kind, ln = raw[pos] & 0x80, raw[pos] & 0x7F, int.from_bytes(raw[pos + 1 : pos + 4], "big")
        blocks.append((kind, raw[pos + 4 : pos + 4 + ln]))
        pos += 4 + ln
        if last:
            break
    order = [b for b in blocks if b[0] == 0] + [b for b in blocks if b[0] == 6] + [b for b in blocks if b[0] not in (0, 6)]
    out = bytearray(b"fLaC")
    for i, (kind, body) in enumerate(order):
        out.append(kind | (0x80 if i == len(order) - 1 else 0))
        out += len(body).to_bytes(3, "big") + body
    return bytes(out) + raw[pos:]


def test_contiguous_blocks_are_fetched_in_one_request(tmp_path):
    data = _mp3_bytes(tmp_path, cover=b"\x89PNG" + b"0" * 1_500_000)
    log = []
    r = read_metadata(_fetcher(data, log), len(data))
    assert r.metadata.title == "Título" and r.artwork and len(r.artwork) > 1_500_000
    # Antes: ~25 peticiones de 64 KiB en serie. Ahora: cabecera, cola y un único tramo.
    assert len(log) <= 4, log


def test_flac_large_picture_beyond_tag_budget_is_still_read(tmp_path):
    # Caso real: FLAC de 26–45 MiB con portada mayor que el presupuesto de etiquetas; antes
    # quedaban sin portada para siempre (artwork_state=error). Ahora se lee SOLO ese bloque.
    data = _flac_with_blocks(tmp_path, picture_size=3_000_000)
    log = []
    r = read_metadata(_fetcher(data, log), len(data), max_bytes=1024 * 1024)
    assert (r.metadata.title, r.metadata.artist, r.metadata.album) == ("Canción", "Intérprete", "Disco")
    assert r.metadata.duration_ms == 10_000 and r.metadata.bitrate_kbps
    assert r.artwork and len(r.artwork) > 3_000_000 and not r.artwork_skipped and r.metadata.has_artwork
    # Etiquetas + portada, sin el audio, en pocas peticiones contiguas.
    assert r.bytes_fetched < 3_000_000 + 300_000 and len(log) <= 8, (r.bytes_fetched, log)


def test_flac_tags_survive_picture_larger_than_artwork_budget(tmp_path):
    from app.services.metadata.range_reader import RangeFile
    from app.services.metadata.reader import _sparse_flac

    data = _flac_with_blocks(tmp_path, picture_size=3_000_000)
    f = RangeFile(_fetcher(data, []), len(data), max_bytes=1024 * 1024)
    audio, skipped, _ = _sparse_flac(f, len(data), 1024 * 1024, artwork_max=2 * 1024 * 1024)
    assert skipped and not audio.pictures and audio["title"] == ["Canción"]
    assert f.bytes_fetched < 300_000


def test_flac_with_small_picture_keeps_cover(tmp_path):
    data = _flac_with_blocks(tmp_path, picture_size=200_000)
    r = read_metadata(_fetcher(data, []), len(data))
    assert r.artwork and len(r.artwork) > 200_000 and not r.artwork_skipped


def test_flac_mentioning_mp4_brand_is_not_read_as_mp4(tmp_path):
    # Caso real: FLAC convertido con ffmpeg; «major_brand=mp41» cae en los primeros 128
    # bytes y empataba con MP4 en la puntuación de Mutagen («not a MP4 file»).
    import mutagen
    from mutagen.mp4 import MP4

    from app.services.metadata.range_reader import RangeFile

    _flac_bytes(tmp_path)
    f = FLAC(tmp_path / "t.flac")
    f.clear_pictures()
    f.delete()
    f = FLAC(tmp_path / "t.flac")
    f.add_tags()
    f.tags.vendor = "Lavf62"
    f["major_brand"] = "mp41"
    f["title"] = "Canción"
    f.save(padding=lambda info: 0)
    data = (tmp_path / "t.flac").read_bytes()
    assert MP4.score("range", None, data[:128]) >= FLAC.score("range", None, data[:128])
    old = RangeFile(lambda a, b: data[a : b + 1], len(data))
    try:
        legacy = mutagen.File(old)
    except Exception:  # noqa: BLE001
        legacy = None
    assert not isinstance(legacy, FLAC)  # la ruta anterior no lo reconocía como FLAC
    r = read_metadata(_fetcher(data, []), len(data))
    assert r.metadata.title == "Canción" and r.metadata.codec == "flac"


def test_untagged_mp3_yields_empty_fields_not_errors(tmp_path):
    frame = b"\xff\xfb\x90\x64" + b"\x00" * 413
    data = frame * 2000
    r = read_metadata(_fetcher(data, []), len(data), filename="x.mp3")
    m = r.metadata
    assert (m.title, m.artist, m.album) == (None, None, None) and m.duration_ms and m.bitrate_kbps == 128
    assert r.artwork is None and not r.artwork_skipped


def test_truncated_flac_is_controlled_error(tmp_path):
    import pytest

    from app.services.metadata.reader import UnsupportedOrCorrupt

    data = _flac_bytes(tmp_path)[:30]
    with pytest.raises(UnsupportedOrCorrupt):
        read_metadata(_fetcher(data, []), len(data))
