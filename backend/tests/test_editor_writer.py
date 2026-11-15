from pathlib import Path

import pytest
from mutagen.flac import FLAC
from mutagen.id3 import ID3, TXXX

from app.services.editor.writer import write_tags
from tests.audio_fixtures import flac, mp3


@pytest.mark.parametrize('extension', ['mp3', 'flac'])
def test_only_selected_tags_change(tmp_path: Path, extension: str):
    path = tmp_path / f'test.{extension}'
    path.write_bytes(mp3(frames=100) if extension == 'mp3' else flac({'title': 'Old', 'artist': 'Keep', 'custom': 'private'}, audio_bytes=1000))
    if extension == 'mp3':
        tags = ID3(path)
        tags.add(TXXX(encoding=3, desc='custom', text='private'))
        tags.save(path)
    tail = path.read_bytes()[-400:]
    write_tags(path, {'title': 'New'}, None)
    if extension == 'mp3':
        tags = ID3(path)
        assert str(tags['TIT2']) == 'New'
        assert str(tags['TPE1']) == 'Artista'
        assert str(tags['TXXX:custom']) == 'private'
    else:
        tags = FLAC(path)
        assert tags['title'] == ['New']
        assert tags['artist'] == ['Keep']
        assert tags['custom'] == ['private']
    assert path.read_bytes()[-400:] == tail


def test_reject_unknown_field_without_writing(tmp_path):
    path = tmp_path / 'test.mp3'
    original = mp3(frames=100)
    path.write_bytes(original)
    with pytest.raises(ValueError):
        write_tags(path, {'path': '/tmp/other'}, None)
    assert path.read_bytes() == original


def test_id3v23_preserves_unselected_dates_and_custom(tmp_path):
    from mutagen.id3 import TYER, TDAT
    p = tmp_path / 'legacy.mp3'
    p.write_bytes(mp3(frames=100))
    tags = ID3(p)
    tags.update_to_v23()
    tags.add(TYER(encoding=1, text='1990'))
    tags.add(TDAT(encoding=1, text='0102'))
    tags.add(TXXX(encoding=1, desc='custom', text='keep'))
    tags.save(p, v2_version=3)
    write_tags(p, {'title': 'Nuevo'}, None)
    saved = ID3(p, translate=False)
    assert saved.version[1] == 3
    assert str(saved['TYER']) == '1990'
    assert str(saved['TDAT']) == '0102'
    assert str(saved['TXXX:custom']) == 'keep'


def test_cover_preserves_back_cover(tmp_path):
    from mutagen.id3 import APIC
    from tests.audio_fixtures import png
    p = tmp_path / 'cover.mp3'
    p.write_bytes(mp3(frames=100, cover=png(size=(10, 10))))
    tags = ID3(p)
    back = png((0, 0, 255), size=(10, 10))
    tags.add(APIC(encoding=3, type=4, desc='Nezzen front', mime='image/png', data=back))
    tags.save(p)
    front = png((0, 255, 0), size=(10, 10))
    write_tags(p, {}, front)
    covers = ID3(p).getall('APIC')
    assert [c.data for c in covers if c.type == 4] == [back]
    assert [c.data for c in covers if c.type == 3] == [front]


def test_edit_invalidates_old_prefetch_without_finishing_new_one():
    from app.services.audio.head_cache import HeadCache
    cache = HeadCache()
    old = cache.begin('account', 'track', 100)
    old.append(b'old')
    cache.invalidate('account', 'track')
    new = cache.begin('account', 'track', 100)
    new.append(b'new')
    cache.finish('account', 'track', 100, True, expected=old)
    assert cache.get('account', 'track', 100) is None
    cache.finish('account', 'track', 100, True, expected=new)
    assert cache.get('account', 'track', 100) == b'new'


@pytest.mark.parametrize('extension', ['mp3', 'flac'])
def test_year_preserves_month_and_day(tmp_path, extension):
    p = tmp_path / f'date.{extension}'
    p.write_bytes(mp3(year='1999-07-10', frames=100) if extension == 'mp3' else flac({'date': '1999-07-10'}, audio_bytes=1000))
    write_tags(p, {'year': '2020'}, None)
    date = str(ID3(p)['TDRC']) if extension == 'mp3' else FLAC(p)['date'][0]
    assert date == '2020-07-10'


def test_selected_lyrics_replace_old_synced_and_unsynced_frames(tmp_path):
    from mutagen.id3 import SYLT, USLT
    p = tmp_path / 'lyrics.mp3'
    p.write_bytes(mp3(frames=100))
    tags = ID3(p)
    tags.add(USLT(encoding=3, lang='spa', desc='', text='Anterior'))
    tags.add(SYLT(encoding=3, lang='spa', desc='', format=2, type=1, text=[('Anterior', 1000)]))
    tags.save(p)
    content = '[00:01.00]<00:01.00>Nueva<00:02.00>'
    write_tags(p, {'lyrics': content}, None)
    saved = ID3(p)
    assert not saved.getall('SYLT')
    assert [frame.text for frame in saved.getall('USLT')] == [content]
    assert str(saved['TPE1']) == 'Artista'


def test_wav_lyrics_are_embedded_without_changing_pcm(tmp_path):
    from mutagen.wave import WAVE
    from app.services.lyrics.embedded import extract_embedded
    from tests.audio_fixtures import wav
    import wave
    path = tmp_path / 'song.wav'
    path.write_bytes(wav(seconds=1))
    with wave.open(str(path), 'rb') as source:
        before = source.readframes(source.getnframes())
    write_tags(path, {'lyrics': '[00:01.00]Nueva letra'}, None)
    assert extract_embedded(WAVE(path).tags) == '[00:01.00]Nueva letra'
    with wave.open(str(path), 'rb') as source:
        assert source.readframes(source.getnframes()) == before


@pytest.mark.parametrize(('extension', 'codec'), [('m4a','aac'), ('ogg','libvorbis'), ('opus','libopus'), ('wma','wmav2')])
def test_synthetic_formats_preserve_decoded_audio(tmp_path, extension, codec):
    import subprocess
    import imageio_ffmpeg
    from mutagen import File
    from app.services.lyrics.embedded import extract_embedded
    from tests.audio_fixtures import wav
    executable = imageio_ffmpeg.get_ffmpeg_exe()
    source = tmp_path / 'source.wav'
    source.write_bytes(wav(seconds=1))
    path = tmp_path / f'song.{extension}'
    subprocess.run([executable, '-v', 'error', '-i', str(source), '-c:a', codec, str(path)], check=True, capture_output=True)
    command = [executable, '-v', 'error', '-i', str(path), '-f', 's16le', '-acodec', 'pcm_s16le', '-']
    before = subprocess.check_output(command)
    write_tags(path, {'lyrics': '[00:01.00]Nueva letra'}, None)
    assert extract_embedded(File(path).tags) == '[00:01.00]Nueva letra'
    assert subprocess.check_output(command) == before
