"""Sincronización de la biblioteca con Google Drive (solo metadatos, sin descargar audio).

Modos:
- ``full``: recorre cada carpeta raíz por niveles (``files.list`` por padre, paginado).
- ``incremental``: aplica la Changes API desde el token guardado.

Seguridad de biblioteca:
- Nunca se borran registros. Ante errores de autenticación, red, cuota o cancelación no se
  marcan ausencias y el token de cambios no avanza.
- ``missing`` (potencialmente eliminado) solo tras un recorrido completo sin errores, o
  cuando la Changes API informa que el archivo salió de las carpetas seleccionadas.
- ``trashed`` cuando Drive lo indica; ``deleted`` solo por confirmación explícita.
"""
from __future__ import annotations

import json
import uuid
from collections import deque
from datetime import UTC, datetime

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.models import Account, DriveFolderNode, MusicFolder, Scan, Track
from app.services.drive.client import DriveClient, DriveFile
from app.services.drive.errors import (
    DriveAuthError,
    DriveCancelled,
    DriveError,
    DriveNotFound,
    DrivePermissionError,
)
from app.services.scanner.formats import audio_extension, stem
from app.services.scanner.job import ScanJob
from app.services.text import build_search_text

SOURCE = "google_drive"


def _now() -> datetime:
    return datetime.now(UTC)


def get_changes_token(s: Session, account_id: str) -> str | None:
    acc = s.get(Account, account_id)
    return acc.changes_token if acc else None


def set_changes_token(s: Session, account_id: str, token: str | None) -> None:
    acc = s.get(Account, account_id)
    if acc is not None:
        acc.changes_token = token


class _Writer:
    """Acumula inserciones/actualizaciones y las confirma en transacciones cortas."""

    def __init__(self, factory: sessionmaker[Session], job: ScanJob, batch: int) -> None:
        self.factory, self.job, self.batch = factory, job, batch
        self.inserts: list[dict] = []
        self.updates: list[dict] = []
        with factory() as s:
            self.existing: dict[str, dict] = {
                r.external_id: dict(r._mapping)
                for r in s.execute(
                    select(
                        Track.id, Track.external_id, Track.folder_id, Track.size_bytes, Track.modified_utc,
                        Track.md5_checksum, Track.availability, Track.filename, Track.path, Track.enrichment_state, Track.title_from_tags,
                        Track.title, Track.artist, Track.album, Track.album_artist, Track.genre,
                    ).where(Track.source == SOURCE, Track.account_id == job.account_id)
                )
            }

    def upsert(self, f: DriveFile, ext: str, root_id: str, rel_path: str) -> None:
        p = self.job.progress
        p.files_seen += 1
        ts = _now()
        prev = self.existing.get(f.id)
        if prev is None:
            title = stem(f.name)
            row = {
                "id": str(uuid.uuid4()), "account_id": self.job.account_id, "folder_id": root_id, "source": SOURCE, "external_id": f.id,
                "parent_external_id": f.parents[0] if f.parents else None, "path": rel_path, "filename": f.name,
                "extension": ext, "mime_type": f.mime_type, "title": title, "size_bytes": f.size,
                "md5_checksum": f.md5, "sha256_checksum": f.sha256, "modified_utc": f.modified, "added_utc": ts,
                "updated_utc": ts, "last_seen_utc": ts, "enrichment_state": "pending", "artwork_state": "pending",
                "availability": "available", "sync_state": "synced", "search_text": build_search_text(title, f.name),
            }
            self.inserts.append(row)
            self.existing[f.id] = {**row}
            p.files_added += 1
        else:
            if prev["folder_id"] != root_id and prev.get("_seen_in_job") == self.job.id:
                return  # duplicado: mismo archivo alcanzado desde otra raíz en este trabajo
            changed = (prev["size_bytes"], _naive(prev["modified_utc"]), prev["md5_checksum"]) != (f.size, _naive(f.modified), f.md5)
            row = {"id": prev["id"], "last_seen_utc": ts, "path": rel_path, "folder_id": root_id,
                   "parent_external_id": f.parents[0] if f.parents else None}
            if prev["filename"] != f.name:
                row |= {"filename": f.name, "extension": ext}
                if not prev.get("title_from_tags"):  # título real de etiquetas: no se pisa con el nombre
                    row["title"] = stem(f.name)
                row["search_text"] = build_search_text(
                    row.get("title", prev["title"]), prev.get("artist"), prev.get("album"),
                    prev.get("album_artist"), prev.get("genre"), f.name,
                )
            if changed:
                # Se conservan metadatos previos; se marcan para re-enriquecer (Entrega C).
                row |= {"size_bytes": f.size, "modified_utc": f.modified, "md5_checksum": f.md5,
                        "sha256_checksum": f.sha256, "mime_type": f.mime_type, "sync_state": "changed",
                        "enrichment_state": "pending", "updated_utc": ts}
                p.files_updated += 1
            else:
                p.files_unchanged += 1
            if prev["availability"] != "available":
                row |= {"availability": "available", "missing_since_utc": None, "updated_utc": ts}
            self.updates.append(row)
            prev.update({k: v for k, v in row.items() if k in prev})
            prev["availability"] = "available"
        self.existing[f.id]["_seen_in_job"] = self.job.id
        if len(self.inserts) + len(self.updates) >= self.batch:
            self.flush()

    def mark(self, track_ids: list[str], availability: str) -> int:
        ts = _now()
        rows = [{"id": i, "availability": availability, "missing_since_utc": ts, "updated_utc": ts} for i in track_ids]
        for i in range(0, len(rows), self.batch):
            with self.factory.begin() as s:
                s.execute(update(Track), rows[i : i + self.batch])
        return len(rows)

    def flush(self) -> None:
        if not self.inserts and not self.updates:
            return
        with self.factory.begin() as s:
            if self.inserts:
                s.execute(Track.__table__.insert(), [{k: v for k, v in r.items() if not k.startswith("_")} for r in self.inserts])
            if self.updates:
                s.execute(update(Track), self.updates)
        self.inserts.clear()
        self.updates.clear()


def _naive(dt: datetime | None) -> datetime | None:
    """SQLite devuelve fechas sin zona; se comparan como UTC naive."""
    if dt is None:
        return None
    return dt.astimezone(UTC).replace(tzinfo=None) if dt.tzinfo else dt


def _start_scan(factory: sessionmaker[Session], folder_id: str | None, mode: str, job: ScanJob) -> str:
    with factory.begin() as s:
        scan = Scan(account_id=job.account_id, folder_id=folder_id, mode=mode, status="running", started_utc=_now())
        s.add(scan)
        s.flush()
        sid = scan.id
    job.scan_ids.append(sid)
    job.progress.scan_id, job.progress.folder_id = sid, folder_id
    return sid


def _finish_scan(factory, scan_id: str, status: str, job: ScanJob, client: DriveClient, message: str | None,  # noqa: ANN001
                 folder_id: str | None = None, folder_status: str | None = None) -> None:
    p = job.progress
    now = _now()
    if message:
        job.message = message
    with factory.begin() as s:
        scan = s.get(Scan, scan_id)
        if scan is not None:
            scan.status, scan.finished_utc, scan.message = status, now, message
            scan.files_seen, scan.files_added, scan.files_updated = p.files_seen, p.files_added, p.files_updated
            scan.files_unchanged, scan.files_missing = p.files_unchanged, p.files_missing
            scan.api_calls, scan.errors_count = client.calls, p.errors_count
            scan.errors_json = json.dumps(p.errors[:50], ensure_ascii=False) if p.errors else None
        if folder_id:
            folder = s.get(MusicFolder, folder_id)
            if folder is not None:
                folder.last_scan_utc, folder.last_scan_status = now, status
                if folder_status:
                    folder.status, folder.status_checked_utc = folder_status, now


def _error_status(exc: DriveError) -> tuple[str, str]:
    if isinstance(exc, DriveCancelled):
        return "cancelled", "Sincronización cancelada; no se marcaron ausencias."
    if isinstance(exc, DriveAuthError):
        return "failed", f"Autenticación: {exc}. Vuelve a conectar Google Drive."
    return "failed", f"{exc} No se marcaron ausencias."


def full_sync_folder(factory: sessionmaker[Session], client: DriveClient, folder_id: str, job: ScanJob, batch: int = 500) -> str:
    with factory() as s:
        folder = s.get(MusicFolder, folder_id)
        if folder is None or folder.source != SOURCE or folder.account_id != job.account_id:
            return "failed"
        root_ext, root_name, kind = folder.external_id, folder.name, folder.kind
    scan_id = _start_scan(factory, folder_id, "full", job)
    job.progress.phase = "discovering"
    writer = _Writer(factory, job, batch)
    nodes: list[dict] = []
    partial = False
    try:
        root = client.get_file(root_ext)
        if kind == "file":
            # Raíz de archivo suelto (modo Picker): solo sus metadatos.
            if root.trashed:
                raise DriveNotFound("El archivo está en la papelera.")
            ext = audio_extension(root.name, root.extension, root.mime_type)
            if ext:
                writer.upsert(root, ext, folder_id, root.name)
            writer.flush()
            job.progress.api_calls = client.calls
            _finish_scan(factory, scan_id, "completed", job, client, None, folder_id, "available")
            return "completed"
        if root.trashed or not root.is_folder:
            raise DriveNotFound("La carpeta raíz está en la papelera o ya no es una carpeta.")
        visited = {root_ext}
        queue: deque[tuple[str, str]] = deque([(root_ext, root_name)])
        while queue:
            if job.cancel_event.is_set():
                raise DriveCancelled("Cancelado")
            parent, parent_path = queue.popleft()
            job.progress.current_dir = parent_path
            job.progress.dirs_seen += 1
            try:
                for f in client.list_children(parent):
                    if f.is_folder:
                        if f.id in visited:
                            continue
                        visited.add(f.id)
                        path = f"{parent_path}/{f.name}"
                        nodes.append({"account_id": job.account_id, "external_id": f.id, "root_id": folder_id, "parent_external_id": parent, "name": f.name, "path": path})
                        queue.append((f.id, path))
                        continue
                    ext = audio_extension(f.name, f.extension, f.mime_type)
                    if ext:
                        writer.upsert(f, ext, folder_id, f"{parent_path}/{f.name}")
            except (DrivePermissionError, DriveNotFound) as exc:
                partial = True  # subcarpeta ilegible: recorrido parcial
                job.add_error(parent_path, str(exc))
            job.progress.api_calls = client.calls
        writer.flush()
    except DriveNotFound as exc:
        writer.flush()
        with factory.begin() as s:
            ids = list(s.scalars(select(Track.id).where(Track.folder_id == folder_id, Track.availability == "available")))
        writer.mark(ids, "unavailable")
        job.add_error(root_name, str(exc))
        _finish_scan(factory, scan_id, "failed", job, client, str(exc), folder_id, "unavailable")
        return "failed"
    except DriveError as exc:
        writer.flush()
        status, msg = _error_status(exc)
        job.add_error(root_name, str(exc))
        fstatus = "auth_required" if isinstance(exc, DriveAuthError) else None
        _finish_scan(factory, scan_id, status, job, client, msg, folder_id, fstatus)
        return status

    job.progress.phase = "finalizing"
    with factory.begin() as s:
        if partial:
            for n in nodes:
                s.merge(DriveFolderNode(**n))
        else:
            s.execute(delete(DriveFolderNode).where(DriveFolderNode.account_id == job.account_id, DriveFolderNode.root_id == folder_id))
            s.execute(DriveFolderNode.__table__.insert(), nodes) if nodes else None
    if partial:
        _finish_scan(factory, scan_id, "partial", job, client, "Algunas carpetas no se pudieron leer; no se marcaron ausencias.", folder_id, "available")
        return "partial"
    if job.progress.dirs_seen == 1 and not nodes and job.progress.files_seen == 0:
        # Raíz sin ningún hijo visible. Con drive.file Google no expone el contenido de una
        # carpeta elegida en el Picker: no es «completada» ni se marcan ausencias.
        with factory() as s:
            acc = s.get(Account, job.account_id)
        if acc is not None and acc.access_mode == "picker":
            _finish_scan(factory, scan_id, "partial", job, client, NO_CONTENT_ACCESS, folder_id, "available")
            return "partial"
        _finish_scan(factory, scan_id, "completed", job, client, "La carpeta no contiene archivos de audio.", folder_id, "available")
        return "completed"
    gone = [v["id"] for v in writer.existing.values()
            if v["folder_id"] == folder_id and v.get("_seen_in_job") != job.id and v["availability"] in ("available", "unavailable")]
    job.progress.files_missing += writer.mark(gone, "missing")
    _finish_scan(factory, scan_id, "completed", job, client, None, folder_id, "available")
    return "completed"


NO_CONTENT_ACCESS = ("Google no dio acceso al contenido de esta carpeta (permiso drive.file). "
                     "Usa el modo de biblioteca completa (drive.readonly) o elige los archivos directamente.")


def incremental_sync(factory: sessionmaker[Session], client: DriveClient, job: ScanJob, batch: int = 500) -> str:
    """Aplica cambios desde el token guardado. El token solo avanza si todo fue bien."""
    with factory() as s:
        token = get_changes_token(s, job.account_id)
        all_roots = list(s.scalars(select(MusicFolder).where(
            MusicFolder.source == SOURCE, MusicFolder.enabled, MusicFolder.account_id == job.account_id)))
        roots = {f.external_id: (f.id, f.name) for f in all_roots if f.kind == "folder"}
        file_roots = {f.external_id: f.id for f in all_roots if f.kind == "file"}
        nodes = {n.external_id: (n.root_id, n.path) for n in s.scalars(select(DriveFolderNode).where(DriveFolderNode.account_id == job.account_id))}
    if token is None:
        return "needs_full"
    scan_id = _start_scan(factory, None, "incremental", job)
    job.progress.phase = "discovering"
    known: dict[str, tuple[str, str]] = {ext: (rid, name) for ext, (rid, name) in roots.items()} | nodes
    writer = _Writer(factory, job, batch)

    def subtree(folder_ext: str) -> list[str]:
        out, stack = [], [folder_ext]
        children: dict[str, list[str]] = {}
        with factory() as s:
            for n in s.scalars(select(DriveFolderNode).where(DriveFolderNode.account_id == job.account_id)):
                children.setdefault(n.parent_external_id or "", []).append(n.external_id)
        while stack:
            cur = stack.pop()
            out.append(cur)
            stack.extend(children.get(cur, []))
        return out

    def walk_new_folder(folder: DriveFile, root_id: str, path: str) -> None:
        queue = deque([(folder.id, path)])
        while queue:
            fid, fpath = queue.popleft()
            for f in client.list_children(fid):
                if f.is_folder:
                    if f.id in known:
                        continue
                    p2 = f"{fpath}/{f.name}"
                    known[f.id] = (root_id, p2)
                    new_nodes.append({"account_id": job.account_id, "external_id": f.id, "root_id": root_id, "parent_external_id": fid, "name": f.name, "path": p2})
                    queue.append((f.id, p2))
                else:
                    ext = audio_extension(f.name, f.extension, f.mime_type)
                    if ext:
                        writer.upsert(f, ext, root_id, f"{fpath}/{f.name}")

    new_nodes: list[dict] = []
    removed_nodes: list[str] = []
    new_token: str | None = None
    try:
        page: str | None = token
        while page:
            if job.cancel_event.is_set():
                raise DriveCancelled("Cancelado")
            changes, nxt, newstart = client.list_changes(page)
            for c in changes:
                f = c.file
                prev = writer.existing.get(c.file_id)
                gone = c.removed or f is None or f.trashed
                if (f is not None and f.is_folder) or (c.file_id in known and c.file_id not in roots):
                    parent = f.parents[0] if f and f.parents else None
                    inside = parent in known if parent else False
                    if gone or not inside:
                        if c.file_id in known and c.file_id not in roots:
                            removed_nodes.append(c.file_id)
                            known.pop(c.file_id, None)
                    elif f is not None and c.file_id not in known:
                        rid, ppath = known[parent]
                        path = f"{ppath}/{f.name}"
                        known[c.file_id] = (rid, path)
                        new_nodes.append({"account_id": job.account_id, "external_id": f.id, "root_id": rid, "parent_external_id": parent, "name": f.name, "path": path})
                        walk_new_folder(f, rid, path)
                    continue
                if gone:
                    if prev is not None and prev["availability"] == "available":
                        state = "trashed" if (f is not None and f.trashed) else "missing"
                        job.progress.files_missing += writer.mark([prev["id"]], state)
                        prev["availability"] = state
                    continue
                assert f is not None
                ext = audio_extension(f.name, f.extension, f.mime_type)
                parent = next((p for p in f.parents if p in known), None)
                if ext and f.id in file_roots:
                    writer.upsert(f, ext, file_roots[f.id], f.name)
                elif ext and parent:
                    rid, ppath = known[parent]
                    writer.upsert(f, ext, rid, f"{ppath}/{f.name}")
                elif prev is not None and prev["availability"] == "available":
                    job.progress.files_missing += writer.mark([prev["id"]], "missing")  # salió de la biblioteca
                    prev["availability"] = "missing"
            job.progress.api_calls = client.calls
            page = nxt
            if newstart:
                new_token = newstart
        writer.flush()
    except DriveError as exc:
        writer.flush()
        status, msg = _error_status(exc)
        job.add_error("Drive", str(exc))
        _finish_scan(factory, scan_id, status, job, client, msg)
        return status

    job.progress.phase = "finalizing"
    with factory.begin() as s:
        for n in new_nodes:
            s.merge(DriveFolderNode(**n))
        for ext in removed_nodes:
            tree = subtree(ext)
            ids = list(s.scalars(select(Track.id).where(
                Track.account_id == job.account_id, Track.parent_external_id.in_(tree), Track.availability == "available")))
            if ids:
                s.execute(update(Track), [{"id": i, "availability": "missing", "missing_since_utc": _now()} for i in ids])
                job.progress.files_missing += len(ids)
            s.execute(delete(DriveFolderNode).where(DriveFolderNode.account_id == job.account_id, DriveFolderNode.external_id.in_(tree)))
        if new_token:
            set_changes_token(s, job.account_id, new_token)
    _finish_scan(factory, scan_id, "completed", job, client, None)
    return "completed"


def confirm_missing(factory: sessionmaker[Session], client: DriveClient, account_id: str, folder_id: str, limit: int = 500) -> int:
    """Operación explícita: verifica en Drive cada canción ``missing``/``trashed`` y la
    marca ``deleted`` solo si Drive responde 404 o sigue en la papelera."""
    with factory() as s:
        rows = s.execute(
            select(Track.id, Track.external_id).where(
                Track.account_id == account_id, Track.folder_id == folder_id, Track.availability.in_(("missing", "trashed"))).limit(limit)
        ).all()
    confirmed = []
    for r in rows:
        try:
            f = client.get_file(r.external_id)
        except DriveNotFound:
            confirmed.append(r.id)
            continue
        if f.trashed:
            confirmed.append(r.id)
    if confirmed:
        with factory.begin() as s:
            s.execute(update(Track), [{"id": i, "availability": "deleted", "updated_utc": _now()} for i in confirmed])
    return len(confirmed)
