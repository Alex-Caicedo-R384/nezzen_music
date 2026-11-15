"""Archivos de audio sintéticos (sin música real) para pruebas."""
from __future__ import annotations

import io
import os
import struct
import tempfile
import wave
from pathlib import Path

from mutagen.flac import FLAC, Picture
from mutagen.id3 import APIC, ID3, TALB, TCON, TDRC, TIT2, TPE1, TPE2, TPOS, TRCK
from PIL import Image


def png(color=(200, 40, 90), size=(800, 800)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, "PNG")
    return buf.getvalue()


def jpeg(color=(20, 120, 200), size=(500, 500)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, "JPEG")
    return buf.getvalue()


def _tmp(suffix: str) -> Path:
    fd, name = tempfile.mkstemp(suffix=suffix)
    os.close(fd)
    return Path(name)


def mp3(title="Título", artist="Artista", album="Álbum", album_artist="Varios", genre="Rock", year="1999",
        track="3/12", disc="1/2", cover: bytes | None = None, frames=3000, tags=True) -> bytes:
    # MPEG-1 Layer III, 128 kbps, 44,1 kHz, estéreo → 417 bytes por frame
    frame = b"\xff\xfb\x90\x64" + b"\x00" * 413
    p = _tmp(".mp3")
    p.write_bytes(frame * frames)
    if tags:
        t = ID3()
        for fr in (TIT2(encoding=3, text=title), TPE1(encoding=3, text=artist), TALB(encoding=3, text=album),
                   TPE2(encoding=3, text=album_artist), TCON(encoding=3, text=genre), TDRC(encoding=3, text=year),
                   TRCK(encoding=3, text=track), TPOS(encoding=3, text=disc)):
            t.add(fr)
        if cover:
            t.add(APIC(encoding=3, mime="image/png", type=3, desc="cover", data=cover))
        t.save(p)
    data = p.read_bytes()
    p.unlink()
    return data


def flac(tags: dict[str, str] | None = None, cover: bytes | None = None, audio_bytes=2_000_000) -> bytes:
    si = struct.pack(">HH", 4096, 4096) + b"\x00\x00\x00" + b"\x00\x00\x00"
    sr, ch, bps, total = 44100, 2, 16, 441000  # 10 s
    si += ((sr << 44) | ((ch - 1) << 41) | ((bps - 1) << 36) | total).to_bytes(8, "big") + b"\x00" * 16
    p = _tmp(".flac")
    p.write_bytes(b"fLaC" + bytes([0x80]) + len(si).to_bytes(3, "big") + si + b"\xff\xf8" + b"\x00" * audio_bytes)
    f = FLAC(p)
    for k, v in (tags or {}).items():
        f[k] = v
    if cover:
        pic = Picture()
        pic.type, pic.mime, pic.data = 3, "image/jpeg", cover
        f.add_picture(pic)
    f.save()
    data = p.read_bytes()
    p.unlink()
    return data


def wav(seconds=1, rate=48000, bits=24) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(bits // 8)
        w.setframerate(rate)
        w.writeframes(b"\x00" * (rate * seconds * 2 * bits // 8))
    return buf.getvalue()


CORRUPT = b"\x00\x01garbage-not-audio" * 1000
