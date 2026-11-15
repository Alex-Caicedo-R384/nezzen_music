import asyncio
import pytest
from unittest.mock import patch

from app.services.lyrics.providers.base import LyricCandidate
from app.services.lyrics.providers.aggregator import LyricsAggregator
from app.services.lyrics.providers.lrclib import LRCLIBProvider
from app.services.lyrics.providers.lyricsplus import LyricsPlusProvider
from app.services.lyrics.providers.lrcred import LRCRedProvider
from app.services.lyrics.providers.unison import UnisonProvider


def test_lrclib_provider(monkeypatch):
    async def _run():
        provider = LRCLIBProvider()

        class FakeResponse:
            status_code = 200

            def json(self):
                return [
                    {
                        "trackName": "Song",
                        "artistName": "Artist",
                        "albumName": "Album",
                        "duration": 200.0,
                        "syncedLyrics": "[00:01.00]Line 1",
                        "plainLyrics": "Line 1",
                    }
                ]

        class FakeClient:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                pass

            async def get(self, url, params=None):
                return FakeResponse()

        monkeypatch.setattr("httpx.AsyncClient", lambda *args, **kwargs: FakeClient())
        results = await provider.search(query="Song Artist", title="Song", artist="Artist", album="Album", duration=200.0)
        assert len(results) == 1
        assert results[0].source == "LRCLIB"
        assert results[0].sync_type == "line"
        assert results[0].content == "[00:01.00]Line 1"
        assert results[0].match_score >= 90

    asyncio.run(_run())


def test_lyricsplus_provider_syllable(monkeypatch):
    async def _run():
        provider = LyricsPlusProvider()

        class FakeResponse:
            status_code = 200

            def json(self):
                return {
                    "type": "Word",
                    "metadata": {"title": "Song", "artist": "Artist"},
                    "lyrics": [
                        {
                            "time": 1250,
                            "duration": 1000,
                            "text": "Hello world",
                            "syllabus": [
                                {"time": 1250, "duration": 400, "text": "Hello "},
                                {"time": 1750, "duration": 500, "text": "world"},
                            ],
                        }
                    ],
                }

        class FakeClient:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                pass

            async def get(self, url, params=None):
                return FakeResponse()

        monkeypatch.setattr("httpx.AsyncClient", lambda *args, **kwargs: FakeClient())
        results = await provider.search(query="Song", title="Song", artist="Artist", album="", duration=2.25)
        assert len(results) == 1
        assert results[0].source == "LyricsPlus"
        assert results[0].sync_type == "word"
        assert "<00:01.250>Hello <00:01.650>" in results[0].content

    asyncio.run(_run())


def test_lrcred_provider_ttml(monkeypatch):
    async def _run():
        provider = LRCRedProvider()

        class FakeClient:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                pass

            async def get(self, url, params=None):
                class Resp:
                    def __init__(self, sc, data, text_val=""):
                        self.status_code = sc
                        self._data = data
                        self.text = text_val

                    def json(self):
                        return self._data

                if "search.json" in url:
                    return Resp(200, {"hits": [{"isrc": "TESTISRC01", "title": "Song", "artist": "Artist", "duration": 120.0}]})
                if "TESTISRC01.json" in url:
                    return Resp(200, {"isrc": "TESTISRC01", "sync": "word", "files": {"ttml": "https://lrc.red/s/TESTISRC01.ttml"}})
                if "TESTISRC01.ttml" in url:
                    ttml = """<tt xmlns="http://www.w3.org/ns/ttml"><body><div>
                        <p begin="00:01.000" end="00:03.000">
                            <span begin="00:01.000" end="00:01.500">Hi </span>
                            <span begin="00:01.500" end="00:02.000">there</span>
                        </p>
                    </div></body></tt>"""
                    return Resp(200, {}, text_val=ttml)
                return Resp(404, {})

        monkeypatch.setattr("httpx.AsyncClient", lambda *args, **kwargs: FakeClient())
        results = await provider.search(query="Song", title="Song", artist="Artist", album="", duration=120.0, isrc="TESTISRC01")
        assert len(results) == 1
        assert results[0].source == "lrc.red"
        assert results[0].sync_type == "word"
        assert results[0].match_score == 100
        assert "<00:01.000>Hi <00:01.500>" in results[0].content

    asyncio.run(_run())


def test_unison_provider_ttml(monkeypatch):
    async def _run():
        provider = UnisonProvider()

        class FakeClient:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                pass

            async def get(self, url, params=None):
                class Resp:
                    def __init__(self, sc, data):
                        self.status_code = sc
                        self._data = data

                    def json(self):
                        return self._data

                if "/lyrics/search" in url:
                    return Resp(200, {"success": True, "data": [{"id": 101, "song": "Song", "artist": "Artist", "duration": 150}]})
                if "/lyrics/101" in url:
                    ttml = """<tt xmlns="http://www.w3.org/ns/ttml"><body><div>
                        <p begin="00:02.000"><span begin="00:02.000" end="00:03.000">Unison </span></p>
                    </div></body></tt>"""
                    return Resp(200, {"success": True, "data": {"id": 101, "lyrics": ttml}})
                return Resp(404, {})

        monkeypatch.setattr("httpx.AsyncClient", lambda *args, **kwargs: FakeClient())
        results = await provider.search(query="Song", title="Song", artist="Artist", album="", duration=150.0)
        assert len(results) == 1
        assert results[0].source == "Unison"
        assert results[0].sync_type == "word"

    asyncio.run(_run())


def test_aggregator_prioritizes_word_over_line_and_isolates_failures():
    async def _run():
        class SuccessWordProvider:
            name = "WordProv"

            async def search(self, **kwargs):
                return [
                    LyricCandidate("Song", "Artist", "Album", 100.0, "[00:01.00]<00:01.00>Word<00:02.00>", "WordProv", "word", 85)
                ]

        class SuccessLineProvider:
            name = "LineProv"

            async def search(self, **kwargs):
                return [
                    LyricCandidate("Song", "Artist", "Album", 100.0, "[00:01.00]Line only", "LineProv", "line", 98)
                ]

        class FailingProvider:
            name = "FailProv"

            async def search(self, **kwargs):
                raise RuntimeError("Network boom")

        agg = LyricsAggregator(providers=[SuccessLineProvider(), FailingProvider(), SuccessWordProvider()])
        candidates = await agg.search(title="Song", artist="Artist", duration=100.0)

        # Error in FailingProvider did not stop results
        assert len(candidates) == 2
        # Word provider comes first despite lower score (85 vs 98), as word sync is prioritized!
        assert candidates[0].source == "WordProv"
        assert candidates[0].sync_type == "word"
        assert candidates[1].source == "LineProv"
        assert candidates[1].sync_type == "line"

    asyncio.run(_run())


def test_editor_lyrics_search_endpoint(client, fake):
    from tests.conftest import login
    login(client, fake, "alice")
    with patch("app.services.lyrics.providers.aggregator.LyricsAggregator.search") as mock_search:
        async def _mock_search(**kwargs):
            return [
                LyricCandidate("Song", "Artist", "Album", 120.0, "[00:01.00]Line 1", "LRCLIB", "line", 95)
            ]
        mock_search.side_effect = _mock_search
        resp = client.get("/api/editor/lyrics/search", params={"title": "Song", "artist": "Artist"})
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert len(data) == 1
        assert data[0]["source"] == "LRCLIB"
        assert data[0]["sync_type"] == "line"
        assert data[0]["match_score"] == 95

