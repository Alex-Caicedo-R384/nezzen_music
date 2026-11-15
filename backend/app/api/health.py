from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.api.deps import db, optional_account
from app.core.config import APP_VERSION
from app.models import Account, MusicFolder, Track
from app.schemas.health import HealthOut

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthOut)
def health(request: Request, s: Session = Depends(db), account: Account | None = Depends(optional_account)) -> HealthOut:
    """Público (healthcheck). Los conteos solo se dan para la cuenta de la sesión."""
    state = request.app.state
    s.execute(text("SELECT 1"))
    revision = s.execute(text("SELECT version_num FROM alembic_version")).scalar()
    tracks = folders = 0
    if account is not None:
        tracks = s.scalar(select(func.count()).select_from(Track).where(Track.account_id == account.id)) or 0
        folders = s.scalar(select(func.count()).select_from(MusicFolder).where(MusicFolder.account_id == account.id)) or 0
    return HealthOut(
        status="ok",
        version=APP_VERSION,
        database="ok",
        schema_revision=revision,
        tracks=tracks,
        folders=folders,
        authenticated=account is not None,
        oauth_available=any(p.available for p in state.oauth_profiles.values()),
        sync_running=state.scan_manager.running,
    )
