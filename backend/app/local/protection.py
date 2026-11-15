"""DPAPI por usuario, sin dependencias extra ni secretos en el navegador."""
import ctypes
import os
from ctypes import wintypes

MAGIC = b"NEZZEN-DPAPI-1\x00"


def is_windows() -> bool:
    return os.name == "nt"


def _dpapi(data: bytes, decrypt: bool = False) -> bytes:
    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]

    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    fn = crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    fn.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.POINTER(Blob),
                   ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    fn.restype = wintypes.BOOL
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    kernel.LocalFree.restype = ctypes.c_void_p
    buffer = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    source, result = Blob(len(data), buffer), Blob()
    # CRYPTPROTECT_UI_FORBIDDEN; nunca CRYPTPROTECT_LOCAL_MACHINE.
    if not fn(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result)):
        raise OSError("No se pudo proteger/abrir el secreto con el perfil de Windows actual.")
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        kernel.LocalFree(result.data)


def protect(data: bytes) -> bytes:
    return MAGIC + _dpapi(data) if is_windows() else data


def unprotect(data: bytes) -> bytes:
    if not data.startswith(MAGIC):
        return data
    if not is_windows():
        raise OSError("Este secreto DPAPI requiere el perfil de Windows que lo creó.")
    return _dpapi(data[len(MAGIC):], decrypt=True)
