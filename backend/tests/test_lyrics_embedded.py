"""Etiquetas Mutagen en memoria; nunca abre una biblioteca musical real."""
import pytest
from mutagen.apev2 import APEv2
from mutagen.id3 import ID3, SYLT, USLT
from mutagen.mp4 import MP4Tags
from mutagen._vorbis import VCommentDict


def test_id3_uslt_keeps_full_unicode_text():
    from app.services.lyrics.embedded import extract_embedded

    tags = ID3()
    tags.add(USLT(encoding=3, lang="spa", text="\ufeff  Árbol  \r\n\r\nCoro"))
    assert extract_embedded(tags) == "  Árbol  \n\nCoro"


def test_id3_sylt_milliseconds_lyrics_precedes_unsynchronized_lyrics():
    from app.services.lyrics.embedded import extract_embedded
    from app.services.lyrics.parser import LyricLine, parse_lyrics

    tags = ID3()
    tags.add(USLT(encoding=3, lang="spa", text="versión sin sincronizar"))
    tags.add(SYLT(encoding=3, lang="spa", format=2, type=1,
                  text=[("  voz  ", 2345), ("eco", 1234), ("repetida", 2345)]))
    content = extract_embedded(tags)
    assert content == "[00:02.345]  voz  \n[00:01.234]eco\n[00:02.345]repetida"
    assert parse_lyrics(content).lines == [
        LyricLine(1234, "eco"), LyricLine(2345, "  voz  "), LyricLine(2345, "repetida"),
    ]


@pytest.mark.parametrize("time_format,content_type", [(1, 1), (2, 0), (2, 2)])
def test_unsupported_sylt_is_not_converted_or_used(time_format, content_type):
    from app.services.lyrics.embedded import extract_embedded

    tags = ID3()
    tags.add(SYLT(encoding=3, lang="spa", format=time_format, type=content_type,
                  text=[("no convertir", 1200)]))
    assert extract_embedded(tags) is None
    tags.add(USLT(encoding=3, lang="spa", text="letra disponible"))
    assert extract_embedded(tags) == "letra disponible"


@pytest.mark.parametrize("key", ["lyrics", "UNSYNCEDLYRICS"])
def test_vorbis_comment_lyrics(key):
    from app.services.lyrics.embedded import extract_embedded

    tags = VCommentDict()
    tags[key] = ["[00:01.50]Árbol\r\n[00:03]Coro"]
    assert extract_embedded(tags) == "[00:01.50]Árbol\n[00:03]Coro"


def test_mp4_lyrics_atom():
    from app.services.lyrics.embedded import extract_embedded

    tags = MP4Tags()
    tags["\xa9lyr"] = ["Voz\nCoro"]
    assert extract_embedded(tags) == "Voz\nCoro"


def test_ape_lyrics_text_value():
    from app.services.lyrics.embedded import extract_embedded

    tags = APEv2()
    tags["Lyrics"] = "Árbol\r\nCoro"
    assert extract_embedded(tags) == "Árbol\nCoro"


@pytest.mark.parametrize("tags", [None, {}, {"lyrics": ["", " \n\t"]}])
def test_missing_or_empty_lyrics_are_not_invented(tags):
    from app.services.lyrics.embedded import extract_embedded

    assert extract_embedded(tags) is None


def test_invalid_embedded_candidate_can_fall_back_to_another_valid_value():
    from app.services.lyrics.embedded import extract_embedded

    tags = VCommentDict()
    tags["lyrics"] = ["a" * (128 * 1024 + 1), "voz\x00incompleta", "Voz completa"]
    assert extract_embedded(tags) == "Voz completa"


@pytest.mark.parametrize("content", ["á" * 65537, "voz\x00truncada"], ids=["over-limit", "nul"])
def test_present_invalid_embedded_lyrics_raise_instead_of_truncating(content):
    from app.services.lyrics.embedded import extract_embedded
    from app.services.lyrics.parser import LyricsError

    tags = ID3()
    tags.add(USLT(encoding=3, lang="spa", text=content))
    with pytest.raises(LyricsError):
        extract_embedded(tags)


def test_invalid_sylt_can_fall_back_to_uslt():
    from app.services.lyrics.embedded import extract_embedded

    tags = ID3()
    frame = SYLT(encoding=3, lang="spa", format=2, type=1, text=[("voz", 1200)])
    frame.text = [("voz", -1)]  # fixture corrupto que un lector no debe aceptar
    tags.add(frame)
    tags.add(USLT(encoding=3, lang="spa", text="texto conservado"))
    assert extract_embedded(tags) == "texto conservado"


def test_only_corrupt_supported_sylt_raises():
    from app.services.lyrics.embedded import extract_embedded
    from app.services.lyrics.parser import LyricsError

    tags = ID3()
    frame = SYLT(encoding=3, lang="spa", format=2, type=1, text=[("voz", 1200)])
    frame.text = [("voz", "sin tiempo")]
    tags.add(frame)
    with pytest.raises(LyricsError):
        extract_embedded(tags)


def test_sylt_multiline_fragments_keep_each_human_line_at_its_timestamp():
    from app.services.lyrics.embedded import extract_embedded
    from app.services.lyrics.parser import LyricLine, parse_lyrics

    tags = ID3()
    tags.add(SYLT(encoding=3, lang="spa", format=2, type=1, text=[("Voz\r\nCoro", 1200)]))
    assert parse_lyrics(extract_embedded(tags)).lines == [LyricLine(1200, "Voz"), LyricLine(1200, "Coro")]


@pytest.mark.parametrize("text", [
    "[00:12]Voz", "[offset:+1000]Voz", "[ar:Voz]Coro", "[nezzen:literal-v1]Voz",
    "[00:99]Voz",
], ids=["timestamp", "offset", "metadata", "literal-marker", "broken-timestamp"])
def test_sylt_bracket_prefix_is_literal_text_and_never_a_control(text):
    from app.services.lyrics.embedded import extract_embedded
    from app.services.lyrics.parser import LyricLine, parse_lyrics

    tags = ID3()
    tags.add(SYLT(encoding=3, lang="spa", format=2, type=1, text=[(text, 2000)]))
    content = extract_embedded(tags)
    assert parse_lyrics(content, format="lrc").lines == [LyricLine(2000, text)]
    # Persistir y volver a cargar la representación no altera ni texto ni tiempo.
    reloaded = parse_lyrics(parse_lyrics(content).content, format="lrc")
    assert reloaded.lines == [LyricLine(2000, text)]
