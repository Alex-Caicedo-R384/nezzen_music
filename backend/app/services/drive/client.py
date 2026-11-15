"""Cliente mínimo de Google Drive API v3 (solo lectura) sobre httpx.

- Selección de campos (``fields``) y ``pageSize`` máximo para minimizar llamadas.
- Reintentos con backoff exponencial + jitter para 429, 5xx, errores de red y 403 por
  cuota (``rateLimitExceeded``/``userRateLimitExceeded``). Respeta ``Retry-After``.
- 401: renueva el access token una vez; si falla, ``DriveAuthError``.
- Nunca descarga contenido salvo en ``open_media`` (rangos explícitos, Entregas C/D).
"""
from __future__ import annotations

import random
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import httpx

from app.services.drive.errors import (
    DriveAuthError,
    DriveCancelled,
    DriveError,
    DriveNotFound,
    DrivePermissionError,
    DriveRateLimited,
    DriveUnavailable,
)

API = "https://www.googleapis.com/drive/v3"
FOLDER_MIME = "application/vnd.google-apps.folder"
SHORTCUT_MIME = "application/vnd.google-apps.shortcut"
FILE_FIELDS = "id,name,mimeType,size,modifiedTime,md5Checksum,sha256Checksum,fileExtension,parents,trashed"
RATE_REASONS = {"rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded"}


@dataclass(frozen=True)
class DriveFile:
    id: str
    name: str
    mime_type: str
    size: int | None
    modified: datetime | None
    md5: str | None
    sha256: str | None
    extension: str | None
    parents: tuple[str, ...]
    trashed: bool

    @property
    def is_folder(self) -> bool:
        return self.mime_type == FOLDER_MIME

    @classmethod
    def from_api(cls, d: dict[str, Any]) -> DriveFile:
        mod = d.get("modifiedTime")
        return cls(
            id=d["id"],
            name=d.get("name", ""),
            mime_type=d.get("mimeType", ""),
            size=int(d["size"]) if d.get("size") is not None else None,
            modified=datetime.fromisoformat(mod.replace("Z", "+00:00")) if mod else None,
            md5=d.get("md5Checksum"),
            sha256=d.get("sha256Checksum"),
            extension=(d.get("fileExtension") or None),
            parents=tuple(d.get("parents") or ()),
            trashed=bool(d.get("trashed", False)),
        )


@dataclass(frozen=True)
class Change:
    file_id: str
    removed: bool
    file: DriveFile | None


def _escape_q(value: str) -> str:
    return value.replace("\\", "\\\\").replace("'", "\\'")


class DriveClient:
    def __init__(
        self,
        http: httpx.Client,
        token_provider: Callable[[bool], str],
        page_size: int = 1000,
        max_retries: int = 5,
        backoff_base: float = 1.0,
        sleep: Callable[[float], None] = time.sleep,
        cancel: threading.Event | None = None,
    ) -> None:
        self.http = http
        self.token_provider = token_provider
        self.page_size = page_size
        self.max_retries = max_retries
        self.backoff_base = backoff_base
        self.sleep = sleep
        self.cancel = cancel
        self.calls = 0
        self.media_bytes = 0  # bytes de contenido leídos (presupuesto de transferencia)
        self._bytes_lock = threading.Lock()

    # --- transporte con reintentos ---
    def _request(self, method: str, url: str, *, params: dict | None = None, headers: dict | None = None, stream: bool = False) -> httpx.Response:
        refreshed = False
        attempt = 0
        while True:
            if self.cancel is not None and self.cancel.is_set():
                raise DriveCancelled("Cancelado")
            token = self.token_provider(False)
            h = {"Authorization": f"Bearer {token}", **(headers or {})}
            self.calls += 1
            try:
                req = self.http.build_request(method, url, params=params, headers=h, timeout=30)
                resp = self.http.send(req, stream=stream)
            except httpx.HTTPError as exc:
                err: DriveError = DriveUnavailable(f"Error de red: {type(exc).__name__}")
                resp = None
            else:
                if resp.status_code < 400:
                    return resp
                err = self._classify(resp)
                if stream:
                    resp.close()
                if resp.status_code == 401 and not refreshed:
                    refreshed = True
                    self.token_provider(True)  # puede lanzar DriveAuthError
                    continue
            if not err.retryable or attempt >= self.max_retries:
                raise err
            delay = self.backoff_base * (2**attempt) + random.uniform(0, self.backoff_base)
            if resp is not None and resp.headers.get("Retry-After", "").isdigit():
                delay = max(delay, float(resp.headers["Retry-After"]))
            self.sleep(min(delay, 64.0))
            attempt += 1

    @staticmethod
    def _classify(resp: httpx.Response) -> DriveError:
        code = resp.status_code
        reason, message = "", ""
        try:
            if not resp.is_stream_consumed:
                resp.read()
            body = resp.json().get("error", {})
            message = body.get("message", "")
            errs = body.get("errors") or [{}]
            reason = errs[0].get("reason", "")
        except Exception:  # noqa: BLE001
            pass
        if code == 401:
            return DriveAuthError("Autorización rechazada por Google.", code)
        if code == 429 or (code == 403 and reason in RATE_REASONS):
            return DriveRateLimited(f"Cuota de Drive excedida ({reason or code}).", code)
        if code == 403:
            return DrivePermissionError(f"Sin permiso: {reason or message or code}", code)
        if code == 404:
            return DriveNotFound("No encontrado en Drive.", code)
        if code == 416:
            return DriveError("Rango no satisfacible.", code)
        if code >= 500:
            return DriveUnavailable(f"Drive respondió {code}.", code)
        return DriveError(f"Drive respondió {code}: {reason or message}", code)

    def _get_json(self, path: str, params: dict) -> dict:
        return self._request("GET", f"{API}{path}", params=params).json()

    # --- consultas ---
    def get_file(self, file_id: str) -> DriveFile:
        return DriveFile.from_api(self._get_json(f"/files/{file_id}", {"fields": FILE_FIELDS, "supportsAllDrives": "true"}))

    def list_children(self, folder_id: str, folders_only: bool = False) -> Iterator[DriveFile]:
        q = f"'{_escape_q(folder_id)}' in parents and trashed = false"
        if folders_only:
            q += f" and mimeType = '{FOLDER_MIME}'"
        token: str | None = None
        while True:
            params = {
                "q": q,
                "fields": f"nextPageToken,files({FILE_FIELDS})",
                "pageSize": str(self.page_size),
                "supportsAllDrives": "true",
                "includeItemsFromAllDrives": "true",
                "orderBy": "folder,name_natural",
            }
            if token:
                params["pageToken"] = token
            data = self._get_json("/files", params)
            for f in data.get("files", []):
                yield DriveFile.from_api(f)
            token = data.get("nextPageToken")
            if not token:
                return

    def start_page_token(self) -> str:
        return self._get_json("/changes/startPageToken", {"supportsAllDrives": "true"})["startPageToken"]

    def list_changes(self, page_token: str) -> tuple[list[Change], str | None, str | None]:
        """Una página de cambios: (cambios, nextPageToken, newStartPageToken)."""
        data = self._get_json(
            "/changes",
            {
                "pageToken": page_token,
                "pageSize": str(self.page_size),
                "fields": f"nextPageToken,newStartPageToken,changes(fileId,removed,file({FILE_FIELDS}))",
                "supportsAllDrives": "true",
                "includeItemsFromAllDrives": "true",
                "includeRemoved": "true",
                "spaces": "drive",
            },
        )
        changes = [
            Change(c["fileId"], bool(c.get("removed")), DriveFile.from_api(c["file"]) if c.get("file") else None)
            for c in data.get("changes", [])
        ]
        return changes, data.get("nextPageToken"), data.get("newStartPageToken")

    def open_media(self, file_id: str, range_header: str | None = None) -> httpx.Response:
        """Respuesta en streaming del contenido (o un rango). El llamador debe cerrarla."""
        headers = {"Range": range_header} if range_header else None
        return self._request("GET", f"{API}/files/{file_id}", params={"alt": "media", "supportsAllDrives": "true"}, headers=headers, stream=True)

    def read_range(self, file_id: str, start: int, end: int) -> bytes:
        """Lee ``[start, end]`` (inclusivo). Si el servidor ignora ``Range`` (responde
        200 con el archivo completo) no se descarga entero: se cierra la conexión tras lo
        pedido y se lanza :class:`RangeIgnored`."""
        want = end - start + 1
        resp = self.open_media(file_id, f"bytes={start}-{end}")
        try:
            if resp.status_code == 206:
                cr = resp.headers.get("content-range", "")
                if cr and not cr.startswith(f"bytes {start}-"):
                    raise RangeIgnored(f"Content-Range inesperado: {cr}")
                return self._count(_read_at_most(resp, want))
            # 200: rango ignorado. Solo es aprovechable si pedimos desde el byte 0.
            data = self._count(_read_at_most(resp, want) if start == 0 else b"")
            raise RangeIgnored("El servidor ignoró la cabecera Range.", data)
        finally:
            resp.close()

    def _count(self, data: bytes) -> bytes:
        with self._bytes_lock:
            self.media_bytes += len(data)
        return data

    def download_limited(self, file_id: str, max_bytes: int) -> bytes:
        """Descarga completa con tope (solo tras autorización explícita del usuario)."""
        resp = self.open_media(file_id)
        try:
            data = self._count(_read_at_most(resp, max_bytes + 1))
            if len(data) > max_bytes:
                raise TransferLimitExceeded(f"El archivo supera el límite autorizado ({max_bytes} bytes).")
            return data
        finally:
            resp.close()


class RangeIgnored(DriveError):
    def __init__(self, message: str, data: bytes = b"") -> None:
        super().__init__(message)
        self.data = data


class TransferLimitExceeded(DriveError):
    pass


def _read_at_most(resp: httpx.Response, limit: int) -> bytes:
    out = bytearray()
    for chunk in resp.iter_bytes(64 * 1024):
        out += chunk
        if len(out) >= limit:
            break
    return bytes(out[:limit])
