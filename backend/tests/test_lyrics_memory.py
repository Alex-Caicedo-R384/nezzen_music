from app.models import Lyrics
from app.services.lyrics.service import LyricsService, LyricsAccessError
from tests.test_lyrics_api import audio_with_lyrics, library, alice
import pytest


def test_memory_lyrics_refresh_does_not_persist_content(client, fake, alice, tmp_path):
    track = library(client, fake, audio_with_lyrics(tmp_path))
    service = LyricsService(client.app.state.session_factory, persist_content=False)
    raw = client.cookies.get('nezzen_session')
    remote = client.app.state.client_factory(None, alice['id'])
    result = service.refresh(alice['id'], track['id'], raw, remote)
    assert result['content'] == 'Primera línea\nSegunda línea'
    assert service.read(alice['id'], track['id'])['content'] == result['content']
    with client.app.state.session_factory() as session:
        assert session.get(Lyrics, track['id']) is None
    with pytest.raises(LyricsAccessError):
        service.save_manual(alice['id'], track['id'], raw, 'No guardar', 'text')
    restarted = LyricsService(client.app.state.session_factory, persist_content=False)
    assert restarted.read(alice['id'], track['id'])['content'] is None
