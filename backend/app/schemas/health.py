from pydantic import BaseModel


class HealthOut(BaseModel):
    status: str
    version: str
    database: str
    schema_revision: str | None
    tracks: int
    folders: int
    authenticated: bool = False
    oauth_available: bool = False
    sync_running: bool = False
