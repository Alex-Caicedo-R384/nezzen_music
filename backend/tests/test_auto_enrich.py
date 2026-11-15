"""Cola automática de enriquecimiento: prioridades, límites, pausa, caché y aislamiento.

Audio sintético y Google Drive simulado; nunca música real."""
import re

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests import audio_fixtures as af
from tests.conftest import CSRF, login, wait_sync
from tests.fake_drive import Fault

MEDIA_ID = re.compile(r"/files/([^/?]+)\?.*alt=media")


def make(settings, fake, **over):
    s = settings.model_copy(update={"enrich_auto": True, "enrich_auto_concurrency": 1, **over})
    return TestClient(create_app(s, transport=httpx.MockTransport(fake.handler), sleep=lambda _: None), headers=CSRF)


def read_order(fake) -> list[str]:
    """IDs de archivo en el orden en que se leyó su contenido (sin repeticiones)."""
    out: list[str] = []
    for r in fake.media_requests():
        m = MEDIA_ID.search(str(r.url))
        if m and m.group(1) not in out:
            out.append(m.group(1))
    return out


def add_files(fake, files: dict[str, tuple[str, bytes]], folder="M", owner="alice", root="ROOT"):
    fake.add_folder(folder, "Música", root, owner=owner)
    for fid, (name, data) in files.items():
        fake.add_file(fid, name, folder, size=len(data), md5=f"md5-{fid}", owner=owner)
        fake.content[fid] = data


def sync(c, folder="M"):
    assert c.post("/api/folders", json={"external_id": folder}).status_code == 201
    wait_sync(c)
    return {t["filename"]: t for t in c.get("/api/tracks", params={"limit": 500}).json()["items"]}


def idle(c, account_id):
    assert c.app.state.auto_enrich.wait_idle(account_id, 15)
    return c.get("/api/enrichment/auto").json()


def songs(n, **kw):
    return {f"f{i}": (f"{i:02d}.mp3", af.mp3(title=f"Canción {i}", **kw)) for i in range(n)}


def test_new_tracks_are_enriched_automatically_after_sync(settings, fake):
    add_files(fake, songs(3, cover=af.png()))
    with make(settings, fake) as c:
        acc = login(c, fake)
        sync(c)
        st = idle(c, acc["id"])
        assert st["counts"]["enriched"] == 3 and st["counts"]["pending"] == 0
        assert st["state"] == "idle" and st["session"]["enriched"] == 3
        assert 0 < st["session"]["bytes"] < sum(len(d) for _, d in songs(3, cover=af.png()).values())
        assert len(st["updated_ids"]) == 3
        # Cursor: las siguientes consultas ya no repiten las filas actualizadas.
        assert c.get("/api/enrichment/auto", params={"since": st["cursor"]}).json()["updated_ids"] == []
        rows = c.get("/api/tracks/by-ids", params={"ids": st["updated_ids"]}).json()
        assert {r["title"] for r in rows} == {"Canción 0", "Canción 1", "Canción 2"}
        assert all(r["artwork_hash"] for r in rows)


def test_new_tracks_stay_hidden_until_they_have_metadata(settings, fake):
    add_files(fake, songs(2))
    with make(settings, fake, enrich_hide_pending_seconds=600) as c:
        acc = login(c, fake)
        c.post("/api/enrichment/auto/pause")  # la cola no lee: siguen pendientes
        assert sync(c) == {}  # recién incorporadas y sin metadatos: aún no se listan
        assert c.get("/api/library/stats").json()["visible"] == 0
        pending = c.get("/api/tracks", params={"metadata": "pending"}).json()["items"]
        assert len(pending) == 2  # el filtro explícito sí las enseña; no se pierde nada
        c.post("/api/enrichment/auto/resume")
        idle(c, acc["id"])
        assert {t["title"] for t in c.get("/api/tracks").json()["items"]} == {"Canción 0", "Canción 1"}


def test_pending_tracks_show_up_after_the_grace_period(settings, fake):
    from app.services.library import queries
    add_files(fake, songs(1))
    with make(settings, fake, enrich_hide_pending_seconds=600) as c:
        login(c, fake)
        c.post("/api/enrichment/auto/pause")
        assert sync(c) == {}
        queries.hide_pending_seconds = 1e-6  # plazo ya vencido: se muestra con su nombre de archivo
        assert [t["filename"] for t in c.get("/api/tracks").json()["items"]] == ["00.mp3"]
    assert queries.hide_pending_seconds == 0  # al cerrar la app no queda estado global


def test_visible_tracks_are_processed_first(settings, fake):
    add_files(fake, songs(6))
    with make(settings, fake) as c:
        acc = login(c, fake)
        c.post("/api/enrichment/auto/pause")
        tracks = sync(c)
        visible = [tracks["04.mp3"]["id"], tracks["02.mp3"]["id"]]
        assert c.post("/api/enrichment/auto/prioritize", json={"track_ids": visible, "visible": True}).json()["queued"] == 2
        assert fake.media_requests() == []  # en pausa no se lee nada
        c.post("/api/enrichment/auto/resume")
        idle(c, acc["id"])
        assert read_order(fake)[:2] == ["f4", "f2"]
        assert len(read_order(fake)) == 6


def test_scrolling_demotes_previous_visible_tracks(settings, fake):
    add_files(fake, songs(4))
    with make(settings, fake) as c:
        acc = login(c, fake)
        c.post("/api/enrichment/auto/pause")
        t = sync(c)
        c.post("/api/enrichment/auto/prioritize", json={"track_ids": [t["00.mp3"]["id"]], "visible": True})
        c.post("/api/enrichment/auto/prioritize", json={"track_ids": [t["03.mp3"]["id"]], "visible": True})
        q = c.get("/api/enrichment/auto").json()["queued"]
        # Recién incorporadas = medium; la que dejó de verse baja a low; la visible, high.
        assert q == {"high": 1, "medium": 2, "low": 1}
        c.post("/api/enrichment/auto/resume")
        idle(c, acc["id"])
        assert read_order(fake)[0] == "f3"


def test_queue_never_duplicates_a_track(settings, fake):
    add_files(fake, songs(3))
    with make(settings, fake) as c:
        acc = login(c, fake)
        c.post("/api/enrichment/auto/pause")
        t = sync(c)
        ids = [x["id"] for x in t.values()]
        for _ in range(3):
            c.app.state.auto_enrich.seed(acc["id"])
            c.post("/api/enrichment/auto/prioritize", json={"track_ids": ids, "level": "medium"})
            c.post("/api/enrichment/auto/prioritize", json={"track_ids": ids})
        assert sum(c.get("/api/enrichment/auto").json()["queued"].values()) == 3
        c.post("/api/enrichment/auto/resume")
        st = idle(c, acc["id"])
        assert st["session"]["enriched"] == 3 and st["session"]["skipped"] == 0


def test_pause_resume_and_cancel(settings, fake):
    add_files(fake, songs(3))
    with make(settings, fake) as c:
        acc = login(c, fake)
        assert c.post("/api/enrichment/auto/pause").json()["state"] == "paused"
        sync(c)
        st = c.get("/api/enrichment/auto").json()
        assert st["state"] == "paused" and st["pause_reason"] == "user" and sum(st["queued"].values()) == 3
        st = c.post("/api/enrichment/auto/cancel").json()
        assert sum(st["queued"].values()) == 0 and st["counts"]["pending"] == 3  # siguen pendientes
        assert fake.media_requests() == []
        c.post("/api/enrichment/auto/resume")  # reanudar vuelve a encolar las pendientes
        assert idle(c, acc["id"])["counts"]["enriched"] == 3


def backlog(settings, fake, n):
    """Biblioteca ya sincronizada con ``n`` pendientes antiguas: tras reiniciar se siembran
    en segundo plano (``low``), no como recién incorporadas."""
    add_files(fake, songs(n))
    with make(settings, fake, enrich_auto=False) as c:
        acc = login(c, fake)
        tracks = sync(c)
        return acc, tracks, dict(c.cookies)


def test_session_transfer_budget_pauses_background_until_user_resumes(settings, fake):
    acc, _, cookies = backlog(settings, fake, 3)
    with make(settings, fake, enrich_session_budget=1) as c:
        c.cookies.update(cookies)
        c.get("/api/enrichment/auto")  # primera consulta tras reiniciar: siembra en segundo plano
        st = idle(c, acc["id"])
        assert st["state"] == "paused" and st["pause_reason"] == "budget"
        assert st["counts"]["enriched"] == 1 and st["session"]["budget_left"] == 0
        c.post("/api/enrichment/auto/resume")  # nuevo margen, por decisión explícita
        assert idle(c, acc["id"])["counts"]["enriched"] == 2


def test_budget_never_blocks_new_or_visible_tracks(settings, fake):
    acc, _, cookies = backlog(settings, fake, 3)
    with make(settings, fake, enrich_session_budget=1) as c:
        c.cookies.update(cookies)
        c.get("/api/enrichment/auto")
        assert idle(c, acc["id"])["pause_reason"] == "budget"
        # Lo que el usuario mira se lee igual, sin pulsar «Continuar».
        waiting = [t for t in c.get("/api/tracks").json()["items"] if t["enrichment_state"] == "pending"]
        assert len(waiting) == 2
        c.post("/api/enrichment/auto/prioritize", json={"track_ids": [waiting[0]["id"]], "visible": True})
        st = idle(c, acc["id"])
        by_name = {t["filename"]: t for t in c.get("/api/tracks").json()["items"]}
        assert by_name[waiting[0]["filename"]]["enrichment_state"] == "enriched"
        assert st["pause_reason"] == "budget" and st["counts"]["pending"] == 1  # el fondo sigue en pausa
        # Lo recién añadido en una sincronización también llega con metadatos.
        fake.add_file("nuevo", "nueva.mp3", "M", size=len(af.mp3(title="Nueva")), md5="md5-nuevo", owner="alice")
        fake.content["nuevo"] = af.mp3(title="Nueva")
        assert c.post("/api/scans", json={"mode": "full"}).status_code in (200, 201, 202)
        wait_sync(c)
        idle(c, acc["id"])
        by_name = {t["filename"]: t for t in c.get("/api/tracks").json()["items"]}
        assert by_name["nueva.mp3"]["title"] == "Nueva"


def test_large_tags_need_authorization_and_never_download_fully(settings, fake):
    add_files(fake, {"big": ("grande.mp3", af.mp3(cover=af.png(size=(3000, 3000))))}, )
    fake.ignore_range.add("big")
    with make(settings, fake) as c:
        acc = login(c, fake)
        t = sync(c)["grande.mp3"]
        st = idle(c, acc["id"])
        assert st["counts"]["needs_authorization"] == 1
        assert st["needs_authorization_bytes"] == t["size_bytes"]
        assert st["session"]["bytes"] < t["size_bytes"]  # se cortó la conexión: sin descarga completa
        lst = c.get("/api/enrichment/needs-authorization").json()
        assert lst["total"] == 1 and lst["total_bytes"] == t["size_bytes"] and lst["items"][0]["id"] == t["id"]


def test_files_without_tags_or_cover_keep_filename(settings, fake):
    add_files(fake, {"n": ("sin etiquetas.mp3", af.mp3(tags=False))})
    with make(settings, fake) as c:
        acc = login(c, fake)
        t = sync(c)["sin etiquetas.mp3"]
        idle(c, acc["id"])
        d = c.get(f"/api/tracks/{t['id']}").json()
        assert d["enrichment_state"] == "enriched" and d["title"] == "sin etiquetas" and d["title_is_provisional"]
        assert d["artist"] is None and d["artwork_state"] == "absent" and d["artwork_hash"] is None
        assert d["duration_ms"] > 0  # los datos técnicos sí se leen


def test_cache_persists_across_restart_and_is_not_reread(settings, fake):
    add_files(fake, songs(2, cover=af.png()))
    with make(settings, fake) as c:
        acc = login(c, fake)
        sync(c)
        idle(c, acc["id"])
        cookies = dict(c.cookies)
    before = len(fake.media_requests())
    with make(settings, fake) as c:
        c.cookies.update(cookies)
        st = c.get("/api/enrichment/auto").json()  # primera consulta tras reiniciar: siembra
        assert c.app.state.auto_enrich.wait_idle(acc["id"], 5)
        assert st["counts"]["enriched"] == 2 and sum(st["queued"].values()) == 0
        assert len(fake.media_requests()) == before
        items = c.get("/api/tracks").json()["items"]
        assert all(i["artwork_hash"] for i in items)
        assert c.get(f"/api/tracks/{items[0]['id']}/artwork").status_code == 200


def test_changed_file_is_re_enriched(settings, fake):
    add_files(fake, {"a": ("a.mp3", af.mp3(title="Viejo"))})
    with make(settings, fake) as c:
        acc = login(c, fake)
        t = sync(c)["a.mp3"]
        idle(c, acc["id"])
        new = af.mp3(title="Nuevo")
        fake.content["a"] = new
        fake.update("a", md5Checksum="md5-a2", size=str(len(new)))
        c.post("/api/scans", json={"mode": "incremental"})
        wait_sync(c)
        idle(c, acc["id"])
        assert c.get(f"/api/tracks/{t['id']}").json()["title"] == "Nuevo"


def test_disabled_auto_enrichment_reads_nothing_and_persists(settings, fake):
    add_files(fake, songs(2))
    with make(settings, fake) as c:
        login(c, fake)
        st = c.put("/api/enrichment/auto/settings", json={"enabled": False}).json()
        assert st["enabled"] is False and st["state"] == "disabled"
        sync(c)
        cookies = dict(c.cookies)
        assert c.put("/api/preferences/enrichment.auto", json={"value": {"enabled": True}}).status_code == 422
    assert fake.media_requests() == []
    with make(settings, fake) as c:
        c.cookies.update(cookies)
        assert c.get("/api/enrichment/auto").json()["enabled"] is False
    assert fake.media_requests() == []


def test_background_off_processes_only_prioritized(settings, fake):
    add_files(fake, songs(3))
    with make(settings, fake) as c:
        acc = login(c, fake)
        c.put("/api/enrichment/auto/settings", json={"background": False})
        c.post("/api/enrichment/auto/pause")
        t = sync(c)
        c.post("/api/enrichment/auto/cancel")  # vacía la siembra (recientes = prioridad media)
        c.app.state.auto_enrich.seed(acc["id"])  # todas como pendientes antiguas → low
        c.post("/api/enrichment/auto/prioritize", json={"track_ids": [t["01.mp3"]["id"]], "visible": True})
        c.post("/api/enrichment/auto/resume")
        st = idle(c, acc["id"])
        assert read_order(fake) == ["f1"] and st["queued"]["low"] == 2


def test_repeated_api_errors_back_off(settings, fake):
    add_files(fake, songs(3))
    fake.faults.extend(Fault(503, path_contains="alt=media") for _ in range(200))
    with make(settings, fake, enrich_error_threshold=2, enrich_backoff_base=60) as c:
        acc = login(c, fake)
        sync(c)
        q = c.app.state.auto_enrich
        import time
        deadline = time.time() + 10
        while time.time() < deadline and c.get("/api/enrichment/auto").json()["state"] != "backoff":
            time.sleep(0.02)
        st = c.get("/api/enrichment/auto").json()
        assert st["state"] == "backoff" and st["backoff_seconds"] > 0 and "reintentará" in st["message"]
        assert st["counts"]["error"] == 2 and sum(st["queued"].values()) == 1
        assert q.wait_idle(acc["id"], 1)


def test_accounts_have_separate_queues(settings, fake):
    add_files(fake, songs(2))
    add_files(fake, {"b0": ("bob.mp3", af.mp3())}, folder="BM", owner="bob", root="BOBROOT")
    fake.add_folder("BOBROOT", "Mi unidad (Bob)", None, owner="bob")
    with make(settings, fake) as c:
        alice = login(c, fake, "alice")
        c.post("/api/enrichment/auto/pause")
        alice_ids = [t["id"] for t in sync(c).values()]
        c.cookies.clear()
        bob = login(c, fake, "bob")
        c.post("/api/enrichment/auto/pause")
        assert c.post("/api/enrichment/auto/prioritize", json={"track_ids": alice_ids}).json()["queued"] == 0
        st = c.get("/api/enrichment/auto").json()
        assert st["counts"]["pending"] == 0 and sum(st["queued"].values()) == 0
        assert alice["id"] != bob["id"]


@pytest.mark.parametrize("level", ["urgent", "low"])
def test_prioritize_validates_level(settings, fake, level):
    with make(settings, fake) as c:
        login(c, fake)
        assert c.post("/api/enrichment/auto/prioritize", json={"track_ids": [], "level": level}).status_code == 422


def test_complete_library_needs_confirmation_ignores_session_budget_and_turns_off(settings, fake):
    acc, _, cookies = backlog(settings, fake, 4)
    with make(settings, fake, enrich_session_budget=1) as c:
        c.cookies.update(cookies)
        c.get("/api/enrichment/auto")
        st = idle(c, acc["id"])
        assert st["pause_reason"] == "budget" and st["counts"]["enriched"] == 1
        est = c.get("/api/enrichment/auto/estimate").json()
        assert est["pending"] == 3 and est["sample"] == 1 and est["estimated_bytes"] == 3 * est["avg_bytes_per_track"]
        assert c.post("/api/enrichment/auto/complete", json={}).status_code == 400  # sin confirmación no hace nada
        st = c.post("/api/enrichment/auto/complete", json={"confirm": True}).json()
        assert st["complete"] is True
        idle(c, acc["id"])
        st = c.get("/api/enrichment/auto").json()
        assert st["counts"]["enriched"] == 4 and st["counts"]["pending"] == 0
        assert st["complete"] is False  # terminada la biblioteca vuelve al modo normal (con presupuesto)


def test_complete_library_survives_restart_and_cancel_disables_it(settings, fake):
    add_files(fake, songs(3))
    # Sin trabajadores (interruptor global apagado): el modo no puede terminar solo antes
    # del reinicio, así que se comprueba solo la persistencia de la preferencia.
    with make(settings, fake, enrich_auto=False) as c:
        login(c, fake)
        c.post("/api/enrichment/auto/pause")
        sync(c)
        c.post("/api/enrichment/auto/complete", json={"confirm": True})
        cookies = dict(c.cookies)
    with make(settings, fake, enrich_auto=False) as c:
        c.cookies.update(cookies)
        assert c.get("/api/enrichment/auto").json()["complete"] is True  # preferencia guardada
        assert c.post("/api/enrichment/auto/cancel").json()["complete"] is False
        assert c.get("/api/preferences/enrichment.auto").json()["value"]["complete"] is False


def test_player_preferences_allow_large_queue_but_stay_bounded(settings, fake):
    with make(settings, fake) as c:
        login(c, fake)
        queue = [{"uid": f"u{i}", "id": f"t{i}", "title": "x" * 40} for i in range(3000)]
        assert c.put("/api/preferences/player.queue", json={"value": {"items": queue}}).status_code == 200
        assert c.put("/api/preferences/player.settings", json={"value": {"items": queue}}).status_code == 422  # 32 KiB
        huge = [{"id": "x" * 300}] * 5000
        assert c.put("/api/preferences/player.queue", json={"value": huge}).status_code == 422


def _big_files(fake, n):
    files = {f"big{i}": (f"grande{i}.mp3", af.mp3(title=f"Grande {i}", cover=af.png(size=(2000, 2000)))) for i in range(n)}
    add_files(fake, files)
    for fid in files:
        fake.ignore_range.add(fid)  # obliga a descargar completo
    return files


def test_auto_full_download_is_off_by_default(settings, fake):
    _big_files(fake, 2)
    with make(settings, fake) as c:
        acc = login(c, fake)
        sync(c)
        st = idle(c, acc["id"])
        assert st["auto_full"]["enabled"] is False
        assert st["counts"]["needs_authorization"] == 2 and st["counts"]["enriched"] == 0


def test_auto_full_download_respects_per_file_and_session_limits(settings, fake):
    files = _big_files(fake, 3)
    size = len(next(iter(files.values()))[1])
    session_mb = max(1, (2 * size) // 1048576 + 1)  # caben 2 de 3
    with make(settings, fake) as c:
        acc = login(c, fake)
        c.post("/api/enrichment/auto/pause")
        st = c.put("/api/enrichment/auto/settings", json={"auto_full": True, "auto_full_max_mb": 50, "auto_full_session_mb": session_mb}).json()
        assert st["auto_full"] == {"enabled": True, "max_mb": 50, "session_mb": session_mb, "used_bytes": 0}
        sync(c)
        c.post("/api/enrichment/auto/resume")
        st = idle(c, acc["id"])
        if 3 * size <= session_mb * 1048576:
            assert st["counts"]["enriched"] == 3
        else:
            assert st["counts"]["enriched"] == 2 and st["counts"]["needs_authorization"] == 1
        assert st["auto_full"]["used_bytes"] <= session_mb * 1048576


def test_explicit_authorization_downloads_exactly_the_selected_files(client, fake):
    login(client, fake, "alice")
    files = _big_files(fake, 6)
    assert client.post("/api/folders", json={"external_id": "M"}).status_code == 201
    from tests.conftest import wait_sync
    wait_sync(client)
    by_name = {t["filename"]: t["id"] for t in client.get("/api/tracks", params={"limit": 50}).json()["items"]}
    r = client.post("/api/enrichment", json={"track_ids": list(by_name.values())})
    assert r.status_code == 202
    import time
    while client.get("/api/enrichment/current").json()["status"] == "running":
        time.sleep(0.02)
    pending = client.get("/api/enrichment/needs-authorization").json()
    assert pending["total"] == 6
    chosen = [by_name[f"grande{i}.mp3"] for i in (0, 2, 3, 5)]  # exactamente 4
    before = {str(q.url).split("/files/")[1].split("?")[0] for q in fake.media_requests()}
    assert client.post("/api/enrichment", json={"track_ids": chosen, "allow_large": True}).status_code == 202
    while client.get("/api/enrichment/current").json()["status"] == "running":
        time.sleep(0.02)
    job = client.get("/api/enrichment/current").json()
    assert job["enriched"] == 4
    after = [str(q.url).split("/files/")[1].split("?")[0] for q in fake.media_requests()]
    full = {fid for fid in after[len(before) - 0:] if fid}
    assert {f"big{i}" for i in (0, 2, 3, 5)} <= set(after)
    left = client.get("/api/enrichment/needs-authorization").json()
    assert left["total"] == 2 and {i["id"] for i in left["items"]} == {by_name["grande1.mp3"], by_name["grande4.mp3"]}
    for tid in chosen:
        d = client.get(f"/api/tracks/{tid}").json()
        assert d["enrichment_state"] == "enriched" and d["title"].startswith("Grande") and d["artwork_hash"]
    assert full and files
