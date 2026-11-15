class DriveError(Exception):
    """Error genérico de Drive. ``retryable`` indica si un reintento posterior puede funcionar."""

    retryable = False

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class DriveNotConfigured(DriveError):
    pass


class DriveAuthError(DriveError):
    """Token ausente, revocado o expirado sin posibilidad de renovación (requiere reconectar)."""


class DrivePermissionError(DriveError):
    pass


class DriveNotFound(DriveError):
    pass


class DriveRateLimited(DriveError):
    retryable = True


class DriveUnavailable(DriveError):
    """Red caída o 5xx persistente."""

    retryable = True


class DriveCancelled(DriveError):
    pass
