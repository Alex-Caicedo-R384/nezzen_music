from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class LyricsWordOut(BaseModel):
    start_ms: int
    end_ms: int
    text: str


class LyricsLineOut(BaseModel):
    time_ms: int
    text: str
    # Solo con LRC mejorado (marcas por palabra); si no, la línea se resalta entera.
    words: list[LyricsWordOut] | None = None


class LyricsOut(BaseModel):
    track_id: str
    status: Literal["not_loaded", "available", "none", "error"]
    source: Literal["embedded", "lrc_file", "manual", "none"] | None
    synced: bool
    content: str | None
    lines: list[LyricsLineOut]
    offset_ms: int
    error: str | None
    updated_utc: datetime | None


class LyricsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: str = Field(min_length=1, max_length=128 * 1024)
    format: Literal["auto", "text", "lrc"] = "auto"


class LyricsOffsetIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    offset_ms: int = Field(ge=-600_000, le=600_000)
