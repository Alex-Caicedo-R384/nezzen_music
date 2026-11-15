"""Caché en disco del inicio de las canciones: datos sintéticos, carpeta temporal."""
import os

from app.services.audio.head_cache import HEAD_BYTES, HeadCache

ACC, MB = "acc-1", 1024 * 1024


def _fill(cache: HeadCache, track: str, size: int, data: bytes) -> None:
    pend = cache.begin(ACC, track, size)
    assert pend is not None
    pend.append(data)
    cache.finish(ACC, track, size, True, expected=pend)


def test_head_survives_restart_and_is_not_fetched_again(tmp_path):
    data = bytes(range(256)) * 8  # archivo pequeño: su inicio es el archivo entero
    _fill(HeadCache(tmp_path, 10 * MB), "t1", len(data), data)
    restarted = HeadCache(tmp_path, 10 * MB)
    assert restarted.begin(ACC, "t1", len(data)) is None  # ya está: no se vuelve a pedir a Drive
    assert restarted.get(ACC, "t1", len(data)) == data
    assert restarted.get(ACC, "t1", len(data) + 1) is None  # archivo modificado: no reutiliza lo viejo


def test_memory_only_by_default_and_invalidate_removes_disk_copy(tmp_path):
    data = b"x" * 4096
    _fill(HeadCache(), "t1", len(data), data)
    assert list(tmp_path.iterdir()) == []
    cache = HeadCache(tmp_path, 10 * MB)
    cache.put(ACC, "t1", len(data), data)
    cache.invalidate(ACC, "t1")
    assert HeadCache(tmp_path, 10 * MB).get(ACC, "t1", len(data)) is None


def test_truncated_or_unsafe_entries_are_ignored(tmp_path):
    cache = HeadCache(tmp_path, 10 * MB)
    cache.put(ACC, "t1", 5000, b"x" * 100)  # incompleto: no se guarda en disco
    assert not list(tmp_path.glob("*/*.head"))
    cache.put("../fuera", "t1", 100, b"x" * 100)  # nunca sale de su carpeta
    assert not list(tmp_path.parent.glob("fuera/*"))


def test_disk_cap_drops_least_recently_used(tmp_path, monkeypatch):
    from app.services.audio import head_cache
    monkeypatch.setattr(head_cache, "_PRUNE_EVERY", 1)
    cache = HeadCache(tmp_path, 2 * HEAD_BYTES)
    blob = b"a" * HEAD_BYTES
    for i, name in enumerate(["old", "mid", "new"]):
        cache.put(ACC, name, 5 * MB, blob)
        os.utime(tmp_path / ACC / f"{name}-{5 * MB}.head", (1000 + i, 1000 + i))
    cache.put(ACC, "last", 5 * MB, blob)
    names = sorted(f.name.split("-")[0] for f in tmp_path.glob("*/*.head"))
    assert len(names) <= 2 and "old" not in names and "last" in names
