from __future__ import annotations

import threading
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime


@dataclass
class ScanProgress:
    folder_id: str | None = None
    scan_id: str | None = None
    phase: str = "queued"  # queued | discovering | finalizing | done
    current_dir: str | None = None
    dirs_seen: int = 0
    files_seen: int = 0
    files_added: int = 0
    files_updated: int = 0
    files_unchanged: int = 0
    files_missing: int = 0
    api_calls: int = 0
    errors: list[dict[str, str]] = field(default_factory=list)
    errors_count: int = 0


@dataclass
class ScanJob:
    folder_ids: list[str]
    account_id: str = ""
    mode: str = "full"  # full | incremental
    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    cancel_event: threading.Event = field(default_factory=threading.Event)
    status: str = "running"  # running | completed | partial | cancelled | failed
    started_utc: datetime = field(default_factory=lambda: datetime.now(UTC))
    finished_utc: datetime | None = None
    folders_done: int = 0
    progress: ScanProgress = field(default_factory=ScanProgress)
    scan_ids: list[str] = field(default_factory=list)
    message: str | None = None

    MAX_ERRORS = 50

    def add_error(self, path: str, error: str) -> None:
        self.progress.errors_count += 1
        if len(self.progress.errors) < self.MAX_ERRORS:
            self.progress.errors.append({"path": path, "error": error})
