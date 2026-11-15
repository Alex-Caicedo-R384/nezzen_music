"""Google Drive / OAuth simulados en memoria para pruebas (sin red ni cuentas reales)."""
from __future__ import annotations

import base64
import hashlib
import json
import re
from dataclasses import dataclass, field
from urllib.parse import parse_qs

import httpx

FOLDER = "application/vnd.google-apps.folder"


@dataclass
class Fault:
    status: int
    reason: str = ""
    headers: dict = field(default_factory=dict)
    path_contains: str = ""
    network: bool = False


class _CountingStream(httpx.SyncByteStream):
    """Cuenta los bytes que el cliente realmente consume (para detectar descargas completas)."""

    def __init__(self, data: bytes, fake: "FakeDrive") -> None:
        self.data, self.fake = data, fake

    def __iter__(self):
        for i in range(0, len(self.data), 16 * 1024):
            chunk = self.data[i : i + 16 * 1024]
            self.fake.media_bytes += len(chunk)
            yield chunk

    def close(self) -> None:
        self.fake.closed_streams += 1


class FakeDrive:
    def __init__(self) -> None:
        self.files: dict[str, dict] = {}
        self.content: dict[str, bytes] = {}
        self.changes: list[tuple[str, bool]] = []
        self.faults: list[Fault] = []
        self.requests: list[httpx.Request] = []
        self.users = {
            "alice": {"permissionId": "perm-alice", "emailAddress": "alice@example.com", "displayName": "Alice"},
            "bob": {"permissionId": "perm-bob", "emailAddress": "bob@example.com", "displayName": "Bob"},
        }
        self.valid_tokens = {"access-1"}
        self.token_user = {"access-1": "alice"}
        self.refresh_valid = True
        self.issued = 1
        self.challenges: dict[str, str] = {}  # code ("code-<usuario>...") -> challenge
        self.token_requests: list[dict] = []
        self.revoked: list[str] = []
        self.granted_scope = "https://www.googleapis.com/auth/drive.readonly"
        self.page_size_cap = 1000
        self.ignore_range: set[str] = set()  # IDs para los que el "servidor" ignora Range (responde 200)
        self.media_bytes = 0
        self.closed_streams = 0
        self.add_folder("ROOT", "Mi unidad", None)
        self.add_folder("BOBROOT", "Mi unidad", None, owner="bob")

    # --- construcción del árbol ---
    def add_folder(self, fid: str, name: str, parent: str | None, record: bool = False, owner: str = "alice") -> None:
        self.files[fid] = {"id": fid, "name": name, "mimeType": FOLDER, "parents": [parent] if parent else [], "trashed": False,
                           "modifiedTime": "2026-01-01T00:00:00Z", "_owner": owner}
        if record:
            self.changes.append((fid, False))

    def add_file(self, fid: str, name: str, parent: str, size: int = 1000, mime: str = "audio/mpeg",
                 modified: str = "2026-02-01T10:00:00.000Z", md5: str | None = "abc", record: bool = False,
                 parents: list[str] | None = None, ext: str | None = "auto", owner: str = "alice") -> None:
        d = {"id": fid, "name": name, "mimeType": mime, "parents": parents or [parent], "size": str(size),
             "modifiedTime": modified, "trashed": False, "_owner": owner}
        if md5:
            d["md5Checksum"] = md5
        if ext == "auto":
            dot = name.rfind(".")
            if dot > 0:
                d["fileExtension"] = name[dot + 1 :]
        self.files[fid] = d
        if record:
            self.changes.append((fid, False))

    def update(self, fid: str, **kw) -> None:  # noqa: ANN003
        self.files[fid].update(kw)
        self.changes.append((fid, False))

    def remove(self, fid: str) -> None:
        self.files.pop(fid)
        self.changes.append((fid, True))

    # --- transporte ---
    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        url = request.url
        if url.host == "oauth2.googleapis.com":
            return self._oauth(request)
        for i, f in enumerate(self.faults):
            if f.path_contains in str(url):
                self.faults.pop(i)
                if f.network:
                    raise httpx.ConnectError("boom", request=request)
                body = {"error": {"code": f.status, "message": "fault", "errors": [{"reason": f.reason}]}}
                return httpx.Response(f.status, json=body, headers=f.headers)
        auth = request.headers.get("authorization", "")
        token = auth.removeprefix("Bearer ")
        if token not in self.valid_tokens:
            return httpx.Response(401, json={"error": {"code": 401, "message": "Invalid Credentials", "errors": [{"reason": "authError"}]}})
        user = self.token_user.get(token, "alice")
        path = url.path
        q = dict(url.params)
        if path == "/drive/v3/about":
            return httpx.Response(200, json={"user": self.users[user]})
        if path == "/drive/v3/changes/startPageToken":
            return httpx.Response(200, json={"startPageToken": str(len(self.changes))})
        if path == "/drive/v3/changes":
            return self._changes(int(q["pageToken"]), int(q.get("pageSize", 100)), user)
        if path == "/drive/v3/files":
            return self._list(q, user)
        m = re.fullmatch(r"/drive/v3/files/([^/]+)", path)
        if m:
            fid = self._root(user) if m.group(1) == "root" else m.group(1)
            if fid not in self.files or self.files[fid]["_owner"] != user:
                return httpx.Response(404, json={"error": {"code": 404, "message": "File not found", "errors": [{"reason": "notFound"}]}})
            if q.get("alt") == "media":
                return self._media(fid, request.headers.get("range"))
            return httpx.Response(200, json=self._public(self.files[fid]))
        return httpx.Response(404)

    @staticmethod
    def _root(user: str) -> str:
        return "ROOT" if user == "alice" else "BOBROOT"

    @staticmethod
    def _public(f: dict) -> dict:
        return {k: v for k, v in f.items() if not k.startswith("_")}

    def _list(self, q: dict, user: str) -> httpx.Response:
        m = re.search(r"'([^']+)' in parents", q["q"])
        parent = self._root(user) if m and m.group(1) == "root" else (m.group(1) if m else None)
        items = [f for f in self.files.values() if parent in f["parents"] and not f["trashed"] and f["_owner"] == user]
        if "mimeType = " in q["q"]:
            items = [f for f in items if f["mimeType"] == FOLDER]
        items.sort(key=lambda f: (f["mimeType"] != FOLDER, f["name"]))
        size = min(int(q.get("pageSize", 100)), self.page_size_cap)
        start = int(q.get("pageToken", "0"))
        page = items[start : start + size]
        body: dict = {"files": [self._public(f) for f in page]}
        if start + size < len(items):
            body["nextPageToken"] = str(start + size)
        return httpx.Response(200, json=body)

    def _changes(self, start: int, size: int, user: str) -> httpx.Response:
        page = self.changes[start : start + size]
        out = []
        for fid, removed in page:
            f = self.files.get(fid)
            if f is not None and f["_owner"] != user:
                continue  # cada cuenta solo ve sus propios cambios
            c = {"fileId": fid, "removed": removed}
            if not removed and f is not None:
                c["file"] = self._public(f)
            out.append(c)
        body: dict = {"changes": out}
        if start + size < len(self.changes):
            body["nextPageToken"] = str(start + size)
        else:
            body["newStartPageToken"] = str(len(self.changes))
        return httpx.Response(200, json=body)

    def media_requests(self) -> list[httpx.Request]:
        return [r for r in self.requests if r.url.params.get("alt") == "media"]

    def _media(self, fid: str, rng: str | None) -> httpx.Response:
        data = self.content.get(fid, b"")
        if not rng or fid in self.ignore_range:
            return httpx.Response(200, stream=_CountingStream(data, self), headers={"Content-Length": str(len(data))})
        m = re.fullmatch(r"bytes=(\d+)-(\d+)", rng)
        a, b = int(m.group(1)), min(int(m.group(2)), len(data) - 1)
        return httpx.Response(206, stream=_CountingStream(data[a : b + 1], self), headers={"Content-Range": f"bytes {a}-{b}/{len(data)}"})

    def _oauth(self, request: httpx.Request) -> httpx.Response:
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        if request.url.path == "/revoke":
            self.revoked.append(form.get("token", ""))
            return httpx.Response(200)
        self.token_requests.append(form)
        public = form.get("client_id", "").startswith("public-")
        if not public and form.get("client_secret") != "test-secret":
            return httpx.Response(401, json={"error": "invalid_client"})
        if form["grant_type"] == "authorization_code":
            challenge = self.challenges.get(form["code"])
            verifier = form.get("code_verifier", "")
            computed = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
            if challenge is None or computed != challenge:
                return httpx.Response(400, json={"error": "invalid_grant"})
            user = form["code"].split("-")[1]
            self.issued += 1
            tok = f"access-{user}-{self.issued}"
            self.valid_tokens.add(tok)
            self.token_user[tok] = user
            return httpx.Response(200, json={"access_token": tok, "refresh_token": f"refresh-{user}", "expires_in": 3599,
                                             "scope": self.granted_scope, "token_type": "Bearer"})
        if form["grant_type"] == "refresh_token":
            rt = form.get("refresh_token", "")
            if not self.refresh_valid or not rt.startswith("refresh-"):
                return httpx.Response(400, json={"error": "invalid_grant"})
            user = rt.split("-", 1)[1]
            self.issued += 1
            tok = f"access-{user}-{self.issued}"
            self.valid_tokens.add(tok)
            self.token_user[tok] = user
            return httpx.Response(200, json={"access_token": tok, "expires_in": 3599, "scope": self.granted_scope})
        return httpx.Response(400, json={"error": "unsupported_grant_type"})

    def drive_calls(self) -> list[httpx.Request]:
        return [r for r in self.requests if r.url.host == "www.googleapis.com"]

    def dump(self) -> str:
        return json.dumps(self.files)
