import threading

import httpx
import pytest

from app.services.drive.client import DriveClient
from app.services.drive.errors import DriveAuthError, DriveCancelled, DrivePermissionError, DriveRateLimited, DriveUnavailable
from tests.fake_drive import Fault, FakeDrive


def make(fake, sleeps=None, cancel=None, max_retries=5, refresh=None):
    http = httpx.Client(transport=httpx.MockTransport(fake.handler))
    state = {"token": "access-1"}

    def provider(force):
        if force:
            if refresh is None:
                raise DriveAuthError("sin refresh")
            state["token"] = refresh()
        return state["token"]

    return DriveClient(http, provider, page_size=2, max_retries=max_retries, backoff_base=1.0,
                       sleep=(sleeps.append if sleeps is not None else (lambda s: None)), cancel=cancel)


@pytest.fixture
def fake():
    f = FakeDrive()
    f.add_folder("F", "Música", "ROOT")
    for i in range(5):
        f.add_file(f"t{i}", f"t{i}.mp3", "F")
    return f


def test_paginates_with_field_selection(fake):
    c = make(fake)
    ids = [f.id for f in c.list_children("F")]
    assert ids == ["t0", "t1", "t2", "t3", "t4"]
    calls = fake.drive_calls()
    assert len(calls) == 3
    params = dict(calls[0].url.params)
    assert "md5Checksum" in params["fields"] and "nextPageToken" in params["fields"]
    assert params["pageSize"] == "2" and "trashed = false" in params["q"]


@pytest.mark.parametrize("fault", [Fault(429), Fault(503), Fault(500), Fault(403, "userRateLimitExceeded"), Fault(0, network=True)])
def test_retries_recoverable_errors_with_backoff(fake, fault):
    sleeps = []
    fake.faults = [fault, Fault(fault.status, fault.reason, network=fault.network)]
    c = make(fake, sleeps)
    assert len(list(c.list_children("F"))) == 5
    assert len(sleeps) == 2 and sleeps[1] > sleeps[0] >= 1.0  # backoff exponencial


def test_respects_retry_after(fake):
    sleeps = []
    fake.faults = [Fault(429, headers={"Retry-After": "7"})]
    make(fake, sleeps).get_file("F")
    assert sleeps[0] >= 7


def test_gives_up_after_max_retries(fake):
    fake.faults = [Fault(503) for _ in range(4)]
    with pytest.raises(DriveUnavailable):
        make(fake, [], max_retries=2).get_file("F")
    fake.faults = [Fault(429) for _ in range(4)]
    with pytest.raises(DriveRateLimited):
        make(fake, [], max_retries=2).get_file("F")


def test_forbidden_is_not_retried(fake):
    sleeps = []
    fake.faults = [Fault(403, "insufficientFilePermissions")]
    with pytest.raises(DrivePermissionError):
        make(fake, sleeps).get_file("F")
    assert sleeps == []


def test_401_refreshes_once(fake):
    fake.valid_tokens = {"fresh"}
    c = make(fake, refresh=lambda: "fresh")
    assert c.get_file("F").name == "Música"


def test_401_after_refresh_raises_auth_error(fake):
    fake.valid_tokens = set()
    c = make(fake, refresh=lambda: "still-bad")
    with pytest.raises(DriveAuthError):
        c.get_file("F")


def test_cancellation_stops_requests(fake):
    ev = threading.Event()
    ev.set()
    with pytest.raises(DriveCancelled):
        make(fake, cancel=ev).get_file("F")
    assert fake.drive_calls() == []


def test_media_range(fake):
    fake.content["t0"] = bytes(range(256)) * 4
    assert make(fake).read_range("t0", 10, 19) == bytes(range(10, 20))


def test_read_range_detects_ignored_range_without_reading_everything(fake):
    from app.services.drive.client import RangeIgnored

    fake.content["t0"] = b"x" * 1_000_000
    fake.ignore_range.add("t0")
    with pytest.raises(RangeIgnored) as exc:
        make(fake).read_range("t0", 0, 999)
    assert exc.value.data == b"x" * 1000
    assert fake.media_bytes < 100_000


def test_read_range_rejects_mismatched_content_range(fake):
    from app.services.drive.client import RangeIgnored

    fake.content["t0"] = bytes(range(256)) * 10
    orig = fake._media

    def wrong(fid, rng):
        r = orig(fid, "bytes=0-9")
        return r

    fake._media = wrong
    with pytest.raises(RangeIgnored):
        make(fake).read_range("t0", 100, 109)


def test_read_range_truncates_oversized_partial_body(fake):
    fake.content["t0"] = bytes(range(256)) * 10
    orig = fake._media
    fake._media = lambda fid, rng: orig(fid, rng.replace("-109", "-199"))
    assert make(fake).read_range("t0", 100, 109) == (bytes(range(256)) * 10)[100:110]
