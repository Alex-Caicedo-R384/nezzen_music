"""Protección CSRF para la API con sesión por cookie.

SameSite=Lax no basta en loopback: otra app web en ``127.0.0.1:<otro puerto>`` es del
mismo *site*. Toda petición que modifica estado debe traer la cabecera
``X-Nezzen-CSRF: 1`` (un formulario o ``<img>`` ajeno no puede añadirla y, desde otro
origen, CORS bloquea la cabecera personalizada) y, si trae ``Origin``, debe ser uno
de los orígenes locales permitidos.
"""
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}
HEADER = "x-nezzen-csrf"


class CSRFMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, allowed_origins: list[str]) -> None:  # noqa: ANN001
        super().__init__(app)
        self.allowed = {o.rstrip("/") for o in allowed_origins}

    async def dispatch(self, request: Request, call_next):  # noqa: ANN001, ANN201
        if request.method in UNSAFE and request.url.path.startswith("/api/"):
            origin = request.headers.get("origin")
            if origin is not None and origin.rstrip("/") not in self.allowed:
                return JSONResponse({"detail": {"code": "csrf", "message": "Origen no permitido."}}, status_code=403)
            if request.headers.get(HEADER) != "1":
                return JSONResponse({"detail": {"code": "csrf", "message": "Falta la cabecera anti-CSRF."}}, status_code=403)
        return await call_next(request)
