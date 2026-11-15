import json
import pytest
from app.services.editor import providers


def test_word_lyrics_preserve_provider_timestamps(monkeypatch):
    monkeypatch.setattr(providers, 'fetch', lambda *args, **kwargs: json.dumps({'type': 'Word', 'metadata': {'title': 'Song', 'artist': 'Artist'}, 'lyrics': [
        {'time': 1250, 'duration': 1000, 'text': 'Hello world', 'syllabus': [{'time': 1250, 'duration': 400, 'text': 'Hello '}, {'time': 1750, 'duration': 500, 'text': 'world'}]}
    ]}).encode())
    result = providers.word_lyrics('Song', 'Artist', '', 0)
    assert result[0]['content'] == '[00:01.250]<00:01.250>Hello <00:01.650><00:01.750>world<00:02.250>'
    assert result[0]['source'] == 'LyricsPlus'


def test_line_lyrics_never_invent_word_times(monkeypatch):
    monkeypatch.setattr(providers, 'fetch', lambda *args, **kwargs: json.dumps({'type': 'Line', 'lyrics': [{'time': 1000, 'duration': 1000, 'text': 'Hello world'}]}).encode())
    result = providers.word_lyrics('Song', 'Artist', '', 0)
    assert result[0]['content'] == '[00:01.000]Hello world'


def test_invalid_word_times_rejected(monkeypatch):
    monkeypatch.setattr(providers, 'fetch', lambda *args, **kwargs: json.dumps({'type': 'Word', 'lyrics': [{'time': 0, 'syllabus': [{'time': -1, 'duration': 4, 'text': 'Bad'}]}]}).encode())
    with pytest.raises(ValueError):
        providers.word_lyrics('Song', 'Artist', '', 0)
