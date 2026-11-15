import hashlib
import io

import httpx
import pytest
from mutagen.id3 import ID3

from app.api.deps import drive_client
from app.core.config import DRIVE_FILE
from app.models import Account, Track
from app.services.drive.client import DriveClient
from app.services.editor import service
from tests import audio_fixtures as af
from tests.conftest import login
from tests.test_enrichment import setup_lib


@pytest.fixture(autouse=True)
def clear_previews():
    service._PREVIEWS.clear()
    yield
    service._PREVIEWS.clear()


@pytest.fixture
def song(client, fake):
    account = login(client, fake, 'alice')
    data = af.mp3(frames=100)
    track = setup_lib(client, fake, {'audio': ('Song.mp3', data)})['Song.mp3']
    return account, track, data


def test_preview_local_never_reads_or_writes_audio(client, fake, song):
    _, track, _ = song
    before = len(fake.drive_calls())
    response = client.post(f"/api/tracks/{track['id']}/edit/preview", json={'changes': {'title': 'New'}, 'target': 'local'})
    assert response.status_code == 200, response.text
    assert response.json()['changes']['title']['after'] == 'New'
    assert len(fake.drive_calls()) == before


def test_drive_readonly_rejected_before_download(client, fake, song):
    _, track, _ = song
    before = len(fake.drive_calls())
    response = client.post(f"/api/tracks/{track['id']}/edit/preview", json={'changes': {'title': 'New'}})
    assert response.status_code == 403
    assert len(fake.drive_calls()) == before


def test_local_confirm_preserves_original_and_other_tags(client, song):
    _, track, data = song
    base = f"/api/tracks/{track['id']}/edit"
    p = client.post(base + '/preview', json={'changes': {'title': 'New'}, 'target': 'local'}).json()
    response = client.post(base + '/local', params={'token': p['token'], 'confirmed': 'true', 'extension': 'mp3'}, content=data)
    assert response.status_code == 200, response.text
    tags = ID3(io.BytesIO(response.content))
    assert str(tags['TIT2']) == 'New'
    assert str(tags['TPE1']) == 'Artista'
    assert str(ID3(io.BytesIO(data))['TIT2']) == 'Título'
    assert client.post(base + '/local', params={'token': p['token'], 'confirmed': 'true', 'extension': 'mp3'}, content=data).status_code == 409


@pytest.mark.parametrize('changes', [{'path': '/tmp/secret'}, {'title': ''}, {'year': 'oops'}, {'lyrics': 'x' * (128 * 1024 + 1)}])
def test_invalid_input(client, song, changes):
    _, track, _ = song
    assert client.post(f"/api/tracks/{track['id']}/edit/preview", json={'changes': changes, 'target': 'local'}).status_code == 422


def test_token_is_bound_to_account_and_expires(client, song):
    account, track, _ = song
    p = client.post(f"/api/tracks/{track['id']}/edit/preview", json={'changes': {'title': 'New'}, 'target': 'local'}).json()
    with pytest.raises(service.EditError):
        service.get_preview(p['token'], 'other', track['id'], 'local')
    service._PREVIEWS[p['token']].expires = 0
    with pytest.raises(service.EditError):
        service.get_preview(p['token'], account['id'], track['id'], 'local')


def test_lyrics_word_preview(client, song):
    response = client.post('/api/editor/lyrics-preview', json={'content': '[00:01.00]<00:01.00>Hola <00:02.00>mundo<00:03.00>'})
    assert response.status_code == 200
    assert response.json()['lines'][0]['words'][0]['start_ms'] == 1000


@pytest.mark.parametrize('conflict', [False, True])
@pytest.mark.parametrize('changes', [{'title': 'New'}, {'lyrics': '[00:01.00]Nueva letra'}])
def test_drive_conditional_same_file_update(client, app, song, conflict, changes):
    account, track, data = song
    calls = []
    md5 = hashlib.md5(data).hexdigest()
    with app.state.session_factory.begin() as s:
        a = s.get(Account, account['id'])
        a.granted_scope += ' ' + DRIVE_FILE
        t = s.get(Track, track['id'])
        t.md5_checksum, t.size_bytes = md5, len(data)
    def handler(request):
        calls.append(request)
        if request.method == 'PATCH':
            assert request.url.path.endswith('/files/audio')
            assert request.headers['if-match'] == '"one"'
            body = request.read()
            tags = ID3(io.BytesIO(body))
            if 'lyrics' in changes:
                assert tags.getall('USLT')[0].text == changes['lyrics']
                assert str(tags['TIT2']) == 'Título'
            else:
                assert str(tags['TIT2']) == 'New'
            return httpx.Response(412 if conflict else 200, json={'id': 'audio', 'name': 'Song.mp3', 'size': str(len(body)), 'md5Checksum': hashlib.md5(body).hexdigest()})
        if request.url.params.get('alt') == 'media':
            return httpx.Response(200, content=data)
        return httpx.Response(200, headers={'etag': '"one"'}, json={'id': 'audio', 'name': 'Song.mp3', 'size': str(len(data)), 'md5Checksum': md5, 'capabilities': {'canEdit': True}})
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        app.dependency_overrides[drive_client] = lambda: DriveClient(http, lambda _: 'fake-token')
        try:
            base = f"/api/tracks/{track['id']}/edit"
            p = client.post(base + '/preview', json={'changes': changes})
            assert p.status_code == 200, p.text
            token = p.json()['token']
            response = client.post(base + '/confirm', json={'token': token, 'confirmed': True})
            assert response.status_code == (409 if conflict else 200), response.text
            assert len([r for r in calls if r.method == 'PATCH']) == 1
            assert client.post(base + '/confirm', json={'token': token, 'confirmed': True}).status_code == 409
            with app.state.session_factory() as s:
                saved = s.get(Track, track['id'])
                if 'title' in changes:
                    assert (saved.title == 'New') is (not conflict)
                else:
                    from app.models import Lyrics
                    assert s.get(Lyrics, track['id']) is None
        finally:
            app.dependency_overrides.clear()


def test_failed_local_edit_cleans_disk_and_unlocks(client, song, monkeypatch, tmp_path):
    _, track, _ = song
    monkeypatch.setattr(service.tempfile, 'tempdir', str(tmp_path))
    base = f"/api/tracks/{track['id']}/edit"
    token = client.post(base + '/preview', json={'changes': {'title': 'New'}, 'target': 'local'}).json()['token']
    response = client.post(base + '/local', params={'token': token, 'confirmed': 'true', 'extension': 'mp3'}, content=b'corrupt')
    assert response.status_code == 422
    assert list(tmp_path.glob('nezzen-local-edit-*')) == []
    assert service._EDIT_LOCK.acquire(blocking=False)
    service._EDIT_LOCK.release()


def test_missing_confirmation_is_rejected(client, song):
    _, track, _ = song
    response = client.post(f"/api/tracks/{track['id']}/edit/confirm", json={'token': 'x' * 32})
    assert response.status_code == 422


def test_drive_can_edit_false_rejected(client, app, song):
    account, track, data = song
    md5 = hashlib.md5(data).hexdigest()
    with app.state.session_factory.begin() as s:
        a = s.get(Account, account['id'])
        a.granted_scope += ' ' + DRIVE_FILE
        t = s.get(Track, track['id'])
        t.md5_checksum, t.size_bytes = md5, len(data)
    def handler(request):
        return httpx.Response(200, headers={'etag': '"one"'}, json={
            'id': 'audio', 'name': 'Song.mp3', 'size': str(len(data)),
            'md5Checksum': md5, 'capabilities': {'canEdit': False}
        })
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        app.dependency_overrides[drive_client] = lambda: DriveClient(http, lambda _: 'fake-token')
        try:
            base = f"/api/tracks/{track['id']}/edit"
            p = client.post(base + '/preview', json={'changes': {'title': 'New'}})
            token = p.json()['token']
            response = client.post(base + '/confirm', json={'token': token, 'confirmed': True})
            assert response.status_code == 403
            assert 'canEdit=false' in response.json()['detail']
        finally:
            app.dependency_overrides.clear()


def test_drive_is_app_authorized_false_rejected(client, app, song):
    account, track, data = song
    md5 = hashlib.md5(data).hexdigest()
    with app.state.session_factory.begin() as s:
        a = s.get(Account, account['id'])
        a.granted_scope += ' ' + DRIVE_FILE
        t = s.get(Track, track['id'])
        t.md5_checksum, t.size_bytes = md5, len(data)
    def handler(request):
        return httpx.Response(200, headers={'etag': '"one"'}, json={
            'id': 'audio', 'name': 'Song.mp3', 'size': str(len(data)),
            'md5Checksum': md5, 'capabilities': {'canEdit': True}, 'isAppAuthorized': False
        })
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        app.dependency_overrides[drive_client] = lambda: DriveClient(http, lambda _: 'fake-token')
        try:
            base = f"/api/tracks/{track['id']}/edit"
            p = client.post(base + '/preview', json={'changes': {'title': 'New'}})
            token = p.json()['token']
            response = client.post(base + '/confirm', json={'token': token, 'confirmed': True})
            assert response.status_code == 403
            assert 'isAppAuthorized=false' in response.json()['detail']
        finally:
            app.dependency_overrides.clear()


def test_drive_patch_error_extracts_reason_and_status(client, app, song):
    account, track, data = song
    md5 = hashlib.md5(data).hexdigest()
    with app.state.session_factory.begin() as s:
        a = s.get(Account, account['id'])
        a.granted_scope += ' ' + DRIVE_FILE
        t = s.get(Track, track['id'])
        t.md5_checksum, t.size_bytes = md5, len(data)
    def handler(request):
        if request.method == 'PATCH':
            return httpx.Response(403, json={
                'error': {
                    'code': 403,
                    'message': 'The user has not granted write access Bearer ya29.secret_token_123',
                    'errors': [{'reason': 'insufficientPermissions'}]
                }
            })
        if request.url.params.get('alt') == 'media':
            return httpx.Response(200, content=data)
        return httpx.Response(200, headers={'etag': '"one"'}, json={
            'id': 'audio', 'name': 'Song.mp3', 'size': str(len(data)),
            'md5Checksum': md5, 'capabilities': {'canEdit': True}
        })
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        app.dependency_overrides[drive_client] = lambda: DriveClient(http, lambda _: 'fake-token')
        try:
            base = f"/api/tracks/{track['id']}/edit"
            p = client.post(base + '/preview', json={'changes': {'title': 'New'}})
            token = p.json()['token']
            response = client.post(base + '/confirm', json={'token': token, 'confirmed': True})
            assert response.status_code == 403
            detail = response.json()['detail']
            assert 'HTTP 403: insufficientPermissions' in detail
            # No expone tokens
            assert 'ya29' not in detail and 'secret_token' not in detail
        finally:
            app.dependency_overrides.clear()


def test_drive_can_modify_content_false_rejected(client, app, song):
    account, track, data = song
    md5 = hashlib.md5(data).hexdigest()
    with app.state.session_factory.begin() as s:
        a = s.get(Account, account['id'])
        a.granted_scope += ' ' + DRIVE_FILE
        t = s.get(Track, track['id'])
        t.md5_checksum, t.size_bytes = md5, len(data)
    def handler(request):
        return httpx.Response(200, headers={'etag': '"one"'}, json={
            'id': 'audio', 'name': 'Song.mp3', 'size': str(len(data)),
            'md5Checksum': md5, 'capabilities': {'canEdit': True, 'canModifyContent': False}
        })
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        app.dependency_overrides[drive_client] = lambda: DriveClient(http, lambda _: 'fake-token')
        try:
            base = f"/api/tracks/{track['id']}/edit"
            p = client.post(base + '/preview', json={'changes': {'title': 'New'}})
            token = p.json()['token']
            response = client.post(base + '/confirm', json={'token': token, 'confirmed': True})
            assert response.status_code == 403
            assert 'canModifyContent=false' in response.json()['detail']
        finally:
            app.dependency_overrides.clear()


def test_drive_retry_on_401_token_expired_succeeds(client, app, song):
    account, track, data = song
    md5 = hashlib.md5(data).hexdigest()
    with app.state.session_factory.begin() as s:
        a = s.get(Account, account['id'])
        a.granted_scope += ' ' + DRIVE_FILE
        t = s.get(Track, track['id'])
        t.md5_checksum, t.size_bytes = md5, len(data)
    patch_attempts = []
    tokens_requested = []
    def token_provider(force):
        tokens_requested.append(force)
        return 'token-refreshed' if force else 'token-expired'
    def handler(request):
        if request.method == 'PATCH':
            patch_attempts.append(request)
            if len(patch_attempts) == 1:
                assert request.headers['authorization'] == 'Bearer token-expired'
                return httpx.Response(401, json={'error': {'code': 401, 'message': 'Invalid Credentials'}})
            assert request.headers['authorization'] == 'Bearer token-refreshed'
            body = request.read()
            return httpx.Response(200, json={'id': 'audio', 'name': 'Song.mp3', 'size': str(len(body)), 'md5Checksum': hashlib.md5(body).hexdigest()})
        if request.url.params.get('alt') == 'media':
            return httpx.Response(200, content=data)
        return httpx.Response(200, headers={'etag': '"one"'}, json={
            'id': 'audio', 'name': 'Song.mp3', 'size': str(len(data)),
            'md5Checksum': md5, 'capabilities': {'canEdit': True, 'canModifyContent': True}
        })
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        app.dependency_overrides[drive_client] = lambda: DriveClient(http, token_provider)
        try:
            base = f"/api/tracks/{track['id']}/edit"
            p = client.post(base + '/preview', json={'changes': {'title': 'New'}})
            token = p.json()['token']
            response = client.post(base + '/confirm', json={'token': token, 'confirmed': True})
            assert response.status_code == 200, response.text
            assert len(patch_attempts) == 2
            assert True in tokens_requested  # Force refresh was requested
        finally:
            app.dependency_overrides.clear()


def test_picker_auth_endpoint(client, app, song):
    _, track, _ = song
    response = client.get(f"/api/tracks/{track['id']}/edit/picker-auth")
    assert response.status_code == 200
    data = response.json()
    assert 'file_id' in data and data['file_id'] == 'audio'
    assert 'has_write_scope' in data
    assert 'has_full_scope' in data


def test_full_drive_scope_bypasses_is_app_authorized(client, app, song):
    account, track, data = song
    md5 = hashlib.md5(data).hexdigest()
    with app.state.session_factory.begin() as s:
        a = s.get(Account, account['id'])
        a.granted_scope += ' https://www.googleapis.com/auth/drive'
        t = s.get(Track, track['id'])
        t.md5_checksum, t.size_bytes = md5, len(data)

    def handler(request):
        if request.method == 'PATCH':
            body = request.read()
            return httpx.Response(200, json={'id': 'audio', 'name': 'Song.mp3', 'size': str(len(body)), 'md5Checksum': hashlib.md5(body).hexdigest()})
        if request.url.params.get('alt') == 'media':
            return httpx.Response(200, content=data)
        return httpx.Response(200, headers={'etag': '"one"'}, json={
            'id': 'audio', 'name': 'Song.mp3', 'size': str(len(data)),
            'md5Checksum': md5, 'capabilities': {'canEdit': True, 'canModifyContent': True},
            'isAppAuthorized': False  # Under full drive scope, False must not block!
        })

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        app.dependency_overrides[drive_client] = lambda: DriveClient(http, lambda _: 'fake-token')
        try:
            # Check picker-auth endpoint reports full scope and is_app_authorized: True
            res = client.get(f"/api/tracks/{track['id']}/edit/picker-auth")
            assert res.status_code == 200
            auth_data = res.json()
            assert auth_data['has_full_scope'] is True
            assert auth_data['is_app_authorized'] is True

            # Save drive succeeds without blocking on isAppAuthorized
            base = f"/api/tracks/{track['id']}/edit"
            p = client.post(base + '/preview', json={'changes': {'title': 'Updated'}})
            token = p.json()['token']
            response = client.post(base + '/confirm', json={'token': token, 'confirmed': True})
            assert response.status_code == 200, response.text
        finally:
            app.dependency_overrides.clear()





def test_picker_uses_explicit_configuration(client, app, song):
    from pydantic import SecretStr
    _, track, _ = song
    app.state.settings.google_picker_api_key = SecretStr('synthetic-picker-key')
    app.state.settings.google_project_number = '123456789'
    result = client.get(f"/api/tracks/{track['id']}/edit/picker-auth")
    assert result.status_code == 200
    assert result.json()['api_key'] == 'synthetic-picker-key'
    assert result.json()['app_id'] == '123456789'
    assert result.headers['cache-control'] == 'no-store'
