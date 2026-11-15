from fastapi import HTTPException

from app.services.drive.errors import (
    DriveAuthError,
    DriveError,
    DriveNotConfigured,
    DriveNotFound,
    DrivePermissionError,
    DriveRateLimited,
    DriveUnavailable,
)


def drive_http_error(exc: DriveError) -> HTTPException:
    if isinstance(exc, DriveNotConfigured):
        return HTTPException(503, {"code": "drive_not_configured", "message": str(exc)})
    if isinstance(exc, DriveAuthError):
        return HTTPException(401, {"code": "drive_auth_required", "message": str(exc)})
    if isinstance(exc, DriveNotFound):
        return HTTPException(404, {"code": "drive_not_found", "message": str(exc)})
    if isinstance(exc, DrivePermissionError):
        return HTTPException(403, {"code": "drive_forbidden", "message": str(exc)})
    if isinstance(exc, DriveRateLimited):
        return HTTPException(429, {"code": "drive_rate_limited", "message": str(exc)})
    if isinstance(exc, DriveUnavailable):
        return HTTPException(502, {"code": "drive_unavailable", "message": str(exc)})
    return HTTPException(502, {"code": "drive_error", "message": str(exc)})
