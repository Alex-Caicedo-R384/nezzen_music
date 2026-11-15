import json

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.deps import current_account, db
from app.models import Account
from app.schemas.library import PreferenceIn, PreferenceOut
from app.services.library.preferences import PreferenceError, get_pref, set_pref

router = APIRouter(prefix="/preferences", tags=["preferences"])


@router.get("/{key}", response_model=PreferenceOut)
def read(key: str, s: Session = Depends(db), account: Account = Depends(current_account)) -> PreferenceOut:
    try:
        row = get_pref(s, account.id, key)
    except PreferenceError as exc:
        raise HTTPException(404, str(exc)) from exc
    if row is None:
        return PreferenceOut(key=key, value=None, updated_utc=None)
    return PreferenceOut(key=key, value=json.loads(row.value), updated_utc=row.updated_utc)


@router.put("/{key}", response_model=PreferenceOut)
def write(key: str, body: PreferenceIn, s: Session = Depends(db), account: Account = Depends(current_account)) -> PreferenceOut:
    if key == "enrichment.auto":  # se cambia con PUT /api/enrichment/auto/settings para aplicarse a la cola
        raise HTTPException(422, "Usa /api/enrichment/auto/settings.")
    try:
        row = set_pref(s, account.id, key, body.value)
    except PreferenceError as exc:
        raise HTTPException(422, str(exc)) from exc
    s.commit()
    return PreferenceOut(key=key, value=body.value, updated_utc=row.updated_utc)
