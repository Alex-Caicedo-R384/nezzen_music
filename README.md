# Nezzen Music

Reproductor de música **de código abierto** para tu biblioteca de **Google Drive**. Se ejecuta en tu propio equipo, en modo Windows local o con Docker, y se usa desde el navegador. No hay servidores de Nezzen: tus archivos y tus tokens solo viajan entre tu equipo y Google.

## Windows local sin Docker/WSL

Desde PowerShell, ejecuta `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\desktop\windows\install.ps1` para compilar React e instalar el acceso directo
sin consola, con bandeja Abrir/Salir y un único FastAPI en `127.0.0.1:8765`.
Requiere Python 3.13 y Node solo para la instalación/compilación.
Consulta [instalación, migración de datos, OAuth y validación](docs/WINDOWS_LOCAL.md).
Docker continúa disponible. Validación nativa Windows y Drive real pendiente;
la guía distingue las pruebas sintéticas y las mediciones realizadas.

## Instalación con Docker (alternativa)

Requisitos: [Docker Desktop](https://www.docker.com/products/docker-desktop/) (en Windows, con WSL 2) y Git.

```sh
git clone <repositorio> nezzen_music
cd nezzen_music
docker compose up --build
```

Abre **http://127.0.0.1:5173** y pulsa **Continuar con Google**.

> **Estado actual:** el inicio de sesión **Community**, sin configuración, está **pendiente**: el mantenedor debe registrar el cliente OAuth del proyecto y completar la verificación de Google ([detalles](docs/OAUTH_DESIGN.md)). Hasta entonces, el botón solo funciona en **modo Developer** con tus propias credenciales: [guía de 5 minutos](docs/DEVELOPER_OAUTH.md).

Para detener: `docker compose down`. Tu biblioteca se conserva. **No uses `down -v`** salvo que quieras borrar todos los datos locales.

## Permisos y privacidad

- Solo lectura: Nezzen nunca modifica ni borra archivos de tu Drive.
- Según la configuración, accede **solo a lo que eliges** con el selector de Google (`drive.file`) o lee tus carpetas para mantener la biblioteca al día (`drive.readonly`).
- Los tokens se guardan en un archivo con permisos restringidos (`0600`) en un volumen de Docker de tu equipo; nunca en el navegador.
- Puedes cerrar sesión, revocar el acceso o borrar todos tus datos locales desde el menú de cuenta.

[Política de privacidad](docs/PRIVACY.md) · [Diseño OAuth](docs/OAUTH_DESIGN.md) · [Guía técnica V2](docs/V2_REACT_PYTHON.md)

## Funciones

Biblioteca persistente por cuenta, sincronización incremental con Google Drive, metadatos y portadas, tabla virtualizada con filtros y columnas configurables y reproducción con streaming Range. La búsqueda global (Ctrl+K) localiza sin filtrar la tabla; el doble clic reproduce con la colección completa como cola automática. Incluye aleatorio, repetición, cola persistente y letras normales o sincronizadas desde etiquetas, LRC o importaciones locales.

Modo Cine con portada, letras sincronizadas y ambientación «Atmosphere»; vistas de Álbumes, Artistas y Géneros; interfaz Obsidian Glass + Aurora con Tailwind CSS v4 y Motion.

[Arquitectura](docs/ARCHITECTURE.md) · [Requisitos](docs/REQUIREMENTS.md) · [Roadmap](docs/ROADMAP.md) · [Cine](docs/E3_CINEMA_MODE.md) · [Letras](docs/E2_LYRICS.md) · [Biblioteca](docs/E5_LIBRARY.md) · [Sistema visual](docs/VISUAL_SYSTEM.md)

## Desarrollo

Con el entorno levantado (`docker compose up`), el código se recarga en caliente.

```sh
docker compose exec backend python -m pytest -q   # backend
cd frontend && npm test                            # frontend (Vitest)
cd frontend && npm run lint && npm run build       # lint + TypeScript + build
```

Las pruebas usan datos sintéticos y SQLite temporal; nunca tu biblioteca ni tu cuenta real ([criterios](docs/REAL_VALIDATION.md)). El código C#/.NET de las fases 1–2 se retiró; consulta el historial de Git si lo necesitas.
