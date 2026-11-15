import pytest
from app.services.lyrics.ttml import TTMLParseError, parse_time_ms, ttml_to_lrc
from app.services.lyrics.parser import parse_lyrics


def test_parse_time_ms_formats():
    assert parse_time_ms("00:01:23.456") == 83456
    assert parse_time_ms("01:23.456") == 83456
    assert parse_time_ms("0:22.221") == 22221
    assert parse_time_ms("19.764") == 19764
    assert parse_time_ms("19.764s") == 19764
    assert parse_time_ms("1250ms") == 1250
    assert parse_time_ms("invalid") is None
    assert parse_time_ms("") is None
    assert parse_time_ms(None) is None


def test_ttml_with_word_spans():
    ttml = """<tt xmlns="http://www.w3.org/ns/ttml">
      <body>
        <div>
          <p begin="0:22.221" end="0:24.109">
            <span begin="0:22.221" end="0:23.309">Trans</span><span begin="0:23.309" end="0:24.109">port </span>
          </p>
          <p begin="19.764" end="21.900">
            <span begin="19.764" end="20.105">When</span> <span begin="20.105" end="20.326">you were</span>
          </p>
        </div>
      </body>
    </tt>"""
    lrc, sync_type = ttml_to_lrc(ttml)
    assert sync_type == "word"
    # Should sort by timestamp (19.764 before 22.221)
    lines = lrc.split("\n")
    assert lines[0].startswith("[00:19.764]")
    assert "<00:19.764>When <00:20.105>" in lines[0]
    assert lines[1].startswith("[00:22.221]")
    assert "<00:22.221>Trans<00:23.309>" in lines[1]

    # Verify that parse_lyrics accepts it and parses the words
    parsed = parse_lyrics(lrc)
    assert parsed.synced is True
    assert len(parsed.lines) == 2
    assert parsed.lines[0].words is not None


def test_ttml_without_word_spans_is_line_synced():
    ttml = """<tt xmlns="http://www.w3.org/ns/ttml">
      <body>
        <div>
          <p begin="00:05.500">First line</p>
          <p begin="00:10.000">Second line</p>
        </div>
      </body>
    </tt>"""
    lrc, sync_type = ttml_to_lrc(ttml)
    assert sync_type == "line"
    assert lrc == "[00:05.500]First line\n[00:10.000]Second line"
    parsed = parse_lyrics(lrc)
    assert parsed.synced is True
    assert parsed.lines[0].words is None


def test_ttml_empty_or_invalid_raises():
    with pytest.raises(TTMLParseError):
        ttml_to_lrc("")
    with pytest.raises(TTMLParseError):
        ttml_to_lrc("<invalid xml")
    with pytest.raises(TTMLParseError):
        ttml_to_lrc("<tt><body><div>No paragraphs</div></div></body></tt>")
