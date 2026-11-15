"""Letras sintéticas: validar texto sin alterar su contenido humano."""
import pytest


def test_plain_text_normalizes_bom_and_newlines_without_stripping_human_text():
    from app.services.lyrics.parser import parse_lyrics

    parsed = parse_lyrics("\ufeff  Árbol & <voz>  \r\n\r\n Estribillo\r")
    assert parsed.content == "  Árbol & <voz>  \n\n Estribillo\n"
    assert parsed.synced is False
    assert parsed.lines == []


@pytest.mark.parametrize("content", ["", " \n\t", "\ufeff\r\n", "voz\x00final", "\ud800"])
def test_rejects_empty_nul_or_invalid_unicode_text(content):
    from app.services.lyrics.parser import LyricsError, parse_lyrics

    with pytest.raises(LyricsError):
        parse_lyrics(content)


def test_limit_uses_utf8_bytes_without_truncation():
    from app.services.lyrics.parser import LyricsError, parse_lyrics

    allowed = "á" * 65536
    assert parse_lyrics(allowed).content == allowed
    with pytest.raises(LyricsError):
        parse_lyrics(allowed + "a")


def test_explicit_plain_text_keeps_timestamp_looking_words():
    from app.services.lyrics.parser import parse_lyrics

    parsed = parse_lyrics("[01:02.34]voz", format="text")
    assert parsed.synced is False
    assert parsed.content == "[01:02.34]voz"
    assert parsed.lines == []


def test_lrc_sorts_stably_expands_timestamps_and_applies_global_offset():
    from app.services.lyrics.parser import LyricLine, parse_lyrics

    content = "[ar:Artista]\n[00:02.345][00:01.2]  voz  \n[00:01.200]eco\n[offset:-1500]"
    parsed = parse_lyrics(content)
    assert parsed.content == content
    assert parsed.synced is True
    assert parsed.lines == [
        LyricLine(2700, "  voz  "),
        LyricLine(2700, "eco"),
        LyricLine(3845, "  voz  "),
    ]


@pytest.mark.parametrize("timestamp,time_ms", [
    ("00:00", 0), ("01:02.3", 62300), ("01:02.34", 62340),
    ("01:02.345", 62345), ("125:59.999", 7559999),
])
def test_lrc_timestamp_precision(timestamp, time_ms):
    from app.services.lyrics.parser import LyricLine, parse_lyrics

    assert parse_lyrics(f"[{timestamp}]voz", format="lrc").lines == [LyricLine(time_ms, "voz")]


@pytest.mark.parametrize("offset,want", [("+600000", -600000), ("-600000", 600000), ("12", -12)])
def test_lrc_accepts_offset_boundaries(offset, want):
    from app.services.lyrics.parser import LyricLine, parse_lyrics

    assert parse_lyrics(f"[offset:{offset}]\n[00:00]voz").lines == [LyricLine(want, "voz")]


@pytest.mark.parametrize("offset,want", [("+250", 750), ("-250", 1250)])
def test_positive_lrc_offset_advances_lyrics(offset, want):
    from app.services.lyrics.parser import LyricLine, parse_lyrics

    assert parse_lyrics(f"[00:01]voz\n[offset:{offset}]").lines == [LyricLine(want, "voz")]


def test_lrc_metadata_after_timestamp_is_not_sung_and_inline_offset_applies():
    from app.services.lyrics.parser import LyricLine, parse_lyrics

    parsed = parse_lyrics("[ar:Artista][00:01][offset:+250]voz\n[00:02][ti:Título]eco")
    assert parsed.lines == [LyricLine(750, "voz"), LyricLine(1750, "eco")]


@pytest.mark.parametrize("content", [
    "[150119987579:00.992]voz", "[150119987579:00.991]voz\n[offset:-1]",
    "[99999999999999999999999999999999999999:00]voz",
])
def test_lrc_rejects_final_times_unsafe_for_exact_javascript_milliseconds(content):
    from app.services.lyrics.parser import LyricsError, parse_lyrics

    with pytest.raises(LyricsError):
        parse_lyrics(content, format="lrc")


def test_lrc_accepts_exact_javascript_integer_boundary_after_offset():
    from app.services.lyrics.parser import LyricLine, parse_lyrics

    parsed = parse_lyrics("[150119987579:00.992]voz\n[offset:+1]")
    assert parsed.lines == [LyricLine(9007199254740991, "voz")]


@pytest.mark.parametrize("content", [
    "voz sin marcas", "[ar:Artista]", "[00:60]voz", "[00:01.1234]voz",
    "[00:01,20]voz", "[00:1]voz", "[00:01voz", "[00:01]voz\n[00:70]eco",
    "[offset:+600001]\n[00:01]voz", "[offset:-600001]\n[00:01]voz",
    "[offset:abc]\n[00:01]voz", "[00:01]\n[00:02]   ",
])
def test_explicit_lrc_rejects_malformed_or_empty_lyrics(content):
    from app.services.lyrics.parser import LyricsError, parse_lyrics

    with pytest.raises(LyricsError):
        parse_lyrics(content, format="lrc")


def test_auto_keeps_text_without_valid_timestamps_as_plain_text():
    from app.services.lyrics.parser import parse_lyrics

    parsed = parse_lyrics("[Coro]\n[00:70] es una palabra")
    assert parsed.content == "[Coro]\n[00:70] es una palabra"
    assert parsed.synced is False


def test_lrc_preserves_timestamped_blank_line_as_an_explicit_gap():
    from app.services.lyrics.parser import LyricLine, parse_lyrics

    assert parse_lyrics("[00:01]voz\n[00:02]\n[00:03]eco").lines == [
        LyricLine(1000, "voz"), LyricLine(2000, ""), LyricLine(3000, "eco"),
    ]


def test_unknown_format_is_rejected():
    from app.services.lyrics.parser import LyricsError, parse_lyrics

    with pytest.raises(LyricsError):
        parse_lyrics("voz", format="html")


def test_enhanced_lrc_strips_word_timestamps_and_voice_prefix() -> None:
    from app.services.lyrics.parser import parse_lyrics

    content = "[00:01.70]v1:<00:01.70>I <00:02.024><00:02.024>do<00:02.309>\n[00:03.00]Dile: hola\n"
    parsed = parse_lyrics(content)
    assert [(line.time_ms, line.text) for line in parsed.lines] == [(1700, "I do"), (3000, "Dile: hola")]
    assert parsed.content == content
    words = parsed.lines[0].words
    assert words is not None and [(w.start_ms, w.end_ms, w.text) for w in words] == [(1700, 2024, "I "), (2024, 2309, "do")]
    assert parsed.lines[1].words is None


def test_enhanced_lrc_words_follow_file_offset() -> None:
    from app.services.lyrics.parser import parse_lyrics

    parsed = parse_lyrics("[offset:+200]\n[00:01.00]<00:01.00>Hola <00:01.50>mundo<00:02.00>\n")
    assert [(w.start_ms, w.end_ms, w.text) for w in parsed.lines[0].words] == [(800, 1300, "Hola "), (1300, 1800, "mundo")]
