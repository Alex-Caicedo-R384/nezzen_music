# Nezzen Music V2 — React + Python + Google Drive

> **Estado actual (17 de octubre de 2026):** Entregas C/D implementadas, núcleo de E1 (búsqueda global y cola automática) y E2 (letras) verificados. Cine (E3) pendiente. Ver [letras y verificaciones actuales](E2_LYRICS.md) y [registro de E1](E1_STATUS.md). Las secciones de entregas anteriores conservan su contexto histórico.

Aplicación **web local de uso personal**. El navegador es la interfaz definitiva; el backend corre **solo en Docker**. Fuente de música: **Google Drive API v3** (solo lectura). No se usa la unidad `G:` ni montajes de Drive en Docker.

> Flujo anterior (backend nativo Windows con `scripts/windows/*.ps1` y copia WSL → NTFS): **legado de la Entrega A**. Ya no está en el árbol de trabajo (eliminado en `cd25dcc`) y **no se recomienda** para ejecutar la V2. El proyecto C# también está fuera del árbol y no participa en la ejecución.

## 1. Estado de la Entrega B

| Área | Estado | Verificación |
|---|---|---|
| Docker Compose (frontend + backend) | ✅ Funciona | Build, arranque y healthchecks ejecutados en Docker Desktop 29.6.1 / WSL2 |
| HMR de Vite (`.tsx` y CSS) | ✅ Verificado | Cliente websocket `vite-hmr` recibió `js-update` en ambos tipos de archivo; Edge (Windows) registró `[vite] connected.` |
| Recarga automática de FastAPI | ✅ Verificado | Cambio real en un endpoint: Uvicorn se reinició en ~1 s y la respuesta cambió |
| Persistencia SQLite | ✅ Verificado | Datos intactos tras `docker compose down` + `up` y tras `restart` |
| Acceso desde Windows | ✅ Verificado | `curl.exe` y Edge de Windows → `http://127.0.0.1:5173` y `/api/health` vía proxy |
| Puertos solo en loopback | ✅ Verificado | `Get-NetTCPConnection`: `127.0.0.1:5173` y `127.0.0.1:8765` |
| Inicio de sesión con Google: perfiles Community/Developer, modos `full`/`picker`, cuentas y sesiones | ✅ Implementado · ⚠️ **sin probar con Google real** | Pruebas contra Google simulado ([diseño](OAUTH_DESIGN.md)) |
| Modo Community (sin configuración para el usuario) | ⏳ **Pendiente** de que el mantenedor registre y verifique el cliente | La interfaz lo muestra como pendiente |
| Aislamiento entre cuentas y CSRF | ✅ Implementado | Pruebas de acceso cruzado y de cabecera/Origin |
| Sincronización con Drive (completa + Changes API) | ✅ Implementado · ⚠️ **sin probar con Drive real** | Pruebas contra Drive simulado |
| Tabla virtualizada, orden, filtros, columnas, preferencias | ✅ Funciona | Vitest + capturas en Edge a 1440/768/390 px con 3 000 pistas sintéticas |
| **Entrega C**: metadatos (Mutagen), portadas, caché, progreso, cancelación y autorización de descargas | ✅ Implementado · 🧪 pruebas con audio sintético y Drive simulado · ⏳ **validación pendiente con Google real y música real** | §13 |
| Streaming `GET /api/tracks/{id}/stream` | 🧱 Contrato preparado (Entrega D) | Pruebas de 206/416/401/410 con Drive simulado; sin interfaz de reproducción |

**Google Drive no se ha probado con una cuenta real**: hace falta un cliente OAuth (Developer o Community; ver §5). Hasta completar una conexión autorizada real, la integración se considera *implementada y probada con simulaciones*, no validada.

## 2. Arquitectura

```
Navegador (Windows: Edge/Chrome)
   │  http://127.0.0.1:5173   (puerto publicado solo en loopback)
   ▼
frontend (Docker, node:24)  Vite + React + HMR ── proxy /api ──► backend:8765 (red interna Compose)
                                                                  │
backend (Docker, python:3.13)  FastAPI + Uvicorn --reload         │ HTTPS (tokens solo aquí)
   ├─ SQLite  ─► volumen nezzen_data   (/data/nezzen_v2.db, /data/cache)
   ├─ Tokens  ─► volumen nezzen_secrets (/secrets/google_token.json, 0600)
   └─ Google OAuth + Drive API v3 (drive.readonly)
```

Backend (`backend/app`):

| Paquete | Responsabilidad |
|---|---|
| `api/` | Routers: `health`, `drive` (OAuth/estado/explorar), `folders`, `scans`, `tracks` (+ `library/*`), `preferences` |
| `services/drive/` | `oauth.py` (PKCE, state, refresh, revocación), `client.py` (Drive v3 + reintentos), `tokens.py` (almacén 0600) |
| `services/scanner/` | `drive_sync.py` (completa e incremental), `manager.py` (un trabajo en segundo plano), `formats.py` |
| `services/library/` | Consultas paginadas/filtradas en SQL y preferencias |
| `services/metadata/` | Contratos de enriquecimiento, `RangeFile` + lector Mutagen (Entrega C) |
| `services/audio/stream.py` | Análisis de `Range` y tipos MIME (Entrega D) |

Frontend (`frontend/src`): `features/library` (tabla, filtros, columnas, store y sincronización de preferencias), `features/sources` (Drive y carpetas), `features/sync` (progreso y cancelación), `components/ui` (primitivos Radix al estilo shadcn/ui, escritos a mano).

## 3. Inicio rápido (WSL)

```sh
cd ~/nezzen_music
cp .env.example .env          # solo la primera vez; completar con el cliente OAuth (§4)
docker compose up --build     # arranca frontend y backend con recarga en caliente
# Abrir en Windows: http://127.0.0.1:5173
docker compose down           # detener (la biblioteca y los tokens se conservan)
```

Otros comandos útiles:

```sh
docker compose up -d --build              # en segundo plano
docker compose logs -f backend            # ver logs (y los reinicios de Uvicorn)
docker compose ps                         # estado y healthchecks
docker compose exec backend python -m pytest -q    # pruebas backend (sin red ni cuenta real)
cd frontend && npm ci && npx vitest run && npx tsc -b   # pruebas frontend (Node en WSL)
```

**Nunca** uses `docker compose down -v`: borra los volúmenes, es decir, la biblioteca SQLite y los tokens.

Copia de seguridad del volumen de datos:

```sh
docker run --rm -v nezzen_nezzen_data:/data:ro -v "$PWD":/backup alpine tar czf /backup/nezzen-data-$(date +%F).tgz -C /data .
```

## 4. Docker Compose

| Servicio | Imagen | Puerto | Montajes | Recarga |
|---|---|---|---|---|
| `backend` | `backend/Dockerfile.dev` (python:3.13-slim, usuario 1000) | `127.0.0.1:8765` | `./backend:/app`, `nezzen_data:/data`, `nezzen_secrets:/secrets` | `uvicorn --reload` (WatchFiles sobre `app/` y `alembic/`) |
| `frontend` | `frontend/Dockerfile.dev` (node:24-bookworm-slim, usuario `node`) | `127.0.0.1:5173` | `./frontend:/app`, `frontend_node_modules:/app/node_modules` | Vite HMR |

- **Arranque del backend** (`backend/docker/start-dev.sh`): `python -m app.db.migrate` (Alembic; si falla, sale con error, explica que la base **no** se borró y Docker reintenta) y después Uvicorn. Escucha en `0.0.0.0` *dentro* del contenedor; la exposición se limita al publicar los puertos en `127.0.0.1`.
- **Dependencias reproducibles**: rangos en `requirements*.txt`, versiones exactas en `requirements.lock` (`pip install -r requirements-dev.txt -c requirements.lock`); `npm ci` con `package-lock.json`. Al cambiar el lock, el contenedor frontend vuelve a ejecutar `npm ci` en su volumen. Para regenerar el lock de Python:
  `docker run --rm -v "$PWD/backend:/src:ro" python:3.13-slim sh -c "pip install -q -r /src/requirements-dev.txt && pip freeze --exclude pip"`
- **Healthchecks**: backend → `GET /api/health` (comprueba SQLite y la revisión del esquema); frontend → `GET /`. El frontend espera a que el backend esté *healthy*.
- **Defensa contra DNS rebinding**: `TrustedHostMiddleware` solo acepta `Host` `127.0.0.1`, `localhost` o `backend`.

Variables (`.env`, no versionado; plantilla en `.env.example`):

| Variable | Uso |
|---|---|
| `NEZZEN_GOOGLE_CLIENT_ID` / `_SECRET` / `_TYPE` / `_ACCESS_MODE` | Solo para el modo Developer ([DEVELOPER_OAUTH.md](DEVELOPER_OAUTH.md)). Sin ellas ni cliente Community, la bienvenida muestra que el inicio de sesión no está disponible. |
| `NEZZEN_FRONTEND_PORT` / `NEZZEN_BACKEND_PORT` | Puertos publicados (5173 / 8765 por defecto). Si cambias el del frontend, actualiza la URI de redirección en Google Cloud. |
| `NEZZEN_FORCE_POLLING=true` | Sondeo de archivos si HMR o el reload no detectan cambios (p. ej. código en `/mnt/c`). Con el repositorio en el sistema de archivos de WSL no hace falta. |

Fijadas en `compose.yaml`: `NEZZEN_DATA_DIR=/data`, `NEZZEN_SECRETS_DIR=/secrets`, `NEZZEN_OAUTH_REDIRECT_URI`, `NEZZEN_FRONTEND_URL`, `NEZZEN_BACKEND_URL=http://backend:8765`.

> Las variables de `.env` se inyectan como entorno del contenedor y son visibles con `docker inspect` para el usuario local. Es aceptable para uso personal en loopback; no compartas el `.env` ni la salida de `inspect`.

## 5. Autenticación con Google

Resumen. Comparativa, fuentes oficiales y pasos del mantenedor en **[OAUTH_DESIGN.md](OAUTH_DESIGN.md)**. Credenciales propias en **[DEVELOPER_OAUTH.md](DEVELOPER_OAUTH.md)**. Privacidad en **[PRIVACY.md](PRIVACY.md)**.

- **Perfiles de cliente** (`services/auth/clients.py`):
  - `community`: cliente público «App de escritorio» del mantenedor, leído de `backend/config/oauth-community.json` (no versionado; plantilla `oauth-community.example.json`). Sin ese archivo aparece *pendiente*.
  - `developer`: `NEZZEN_GOOGLE_CLIENT_ID/SECRET/TYPE/ACCESS_MODE` en `.env`.
- **Modos de acceso:** `full` (`drive.readonly`: explorador de carpetas, recorrido completo y Changes API) y `picker` (`drive.file` + Google Picker para apps instaladas; las raíces son las carpetas o archivos elegidos). La lógica de biblioteca y sincronización es la misma en ambos.
- **Flujo:** `GET /api/auth/google/start` → Google → `GET /api/auth/google/callback`, o `POST /api/auth/google/complete` si la redirección apunta a la raíz.
  - Protección: PKCE S256, `state` de un solo uso atado a una cookie HttpOnly, comprobación del scope concedido.
  - La identidad se toma de `about.get` (`permissionId`) con el token recién emitido.
- **Sesión:** cookie `nezzen_session` (HttpOnly, SameSite=Lax, 30 días). En SQLite solo se guarda su SHA-256.
- **Tokens:** un archivo `0600` por cuenta en el volumen `nezzen_secrets`. Nunca van al navegador, a las respuestas de la API ni a los logs (hay una prueba que lo verifica).
- **Controles del usuario:** cerrar sesión, cambiar de cuenta (`select_account`), desconectar (revoca en Google y borra los tokens; conserva la biblioteca) y eliminar los datos locales de la cuenta.
- **Aislamiento:** `account_id` en todas las tablas de biblioteca. Los recursos ajenos responden 404 y los trabajos de sincronización solo son visibles para su cuenta.
- **CSRF:** las peticiones mutantes requieren `X-Nezzen-CSRF: 1` y un `Origin` local.
- **Sin acceso remoto:** puertos publicados solo en `127.0.0.1` y `TrustedHostMiddleware`.
- **Migración `0003`:** los datos sin cuenta de la Entrega B quedan invisibles hasta que los reclama la cuenta cuyo correo coincide con el del token heredado.

## 6. Biblioteca y sincronización

- **Arranque**: la biblioteca se lee inmediatamente desde SQLite. No se piden carpetas otra vez ni se escanea nada al iniciar. Los escaneos que quedaron `running` por un cierre abrupto se marcan como `interrupted`.
- **Raíces** (`music_folders`, por cuenta): carpeta o, en modo Picker, archivo suelto (`kind`); ID de Drive (`external_id`), nombre, ruta de presentación, habilitada, estado (`available | unavailable | auth_required | unknown`), fecha y resultado del último escaneo. Se rechazan duplicados y raíces anidadas en cualquier dirección.
- **Añadir carpeta** lanza una sincronización completa de esa carpeta.
- **Actualizar** (botón principal) = **incremental** con la Changes API. Si todavía no hay token de cambios, hace una completa. Las raíces nunca sincronizadas reciben una completa.
- **Sincronización completa** (por carpeta): recorrido por niveles con `files.list` (`'<id>' in parents and trashed = false`, `pageSize=1000`, `fields` mínimos, compatible con unidades compartidas). Detecta ciclos y omite accesos directos.
- **Incremental**: `changes.list` desde el token guardado **por cuenta** (`accounts.changes_token`; no es un secreto). Aplica altas, cambios, renombrados, movimientos dentro y fuera de la biblioteca, subcarpetas nuevas (se recorren) y archivos enviados a la papelera o eliminados. **El token solo avanza si todas las páginas se procesaron sin error.** El token inicial se toma *antes* del primer recorrido completo para no perder cambios ocurridos durante él.
- **Descubrimiento solo con metadatos**: nunca se descarga contenido (lo verifica una prueba). Se guardan el ID del archivo, el ID de la carpeta padre, nombre, MIME, extensión, tamaño, fecha de modificación, `md5Checksum` y `sha256Checksum` cuando Drive los proporciona, estado de sincronización y estado de metadatos.
- **Formatos**: MP3, FLAC, WAV, M4A, AAC, OGG y OPUS. **Manda la extensión**; el MIME solo se usa como respaldo si el nombre no tiene extensión (Drive suele informar `application/octet-stream`). Los documentos de Google, accesos directos y otros tipos se ignoran.
- **Cambios detectados** por tamaño, fecha o md5: se conservan los metadatos previos, `sync_state=changed` y `enrichment_state=pending`. Un renombrado conserva el registro gracias al ID estable de Drive.
- **Duplicados**: restricción única `(source, external_id)`. Un archivo con dos carpetas padre se registra una sola vez.
- **Lotes**: inserciones y actualizaciones en transacciones cortas (500 por defecto), con WAL y `busy_timeout`, para no bloquear SQLite.
- **Progreso y cancelación**: `GET /api/scans/current` (encontrados, nuevos, modificados, ausentes, carpetas, llamadas a la API, errores) y `POST /api/scans/current/cancel`. Hay un solo trabajo a la vez.
- **Cuotas**: reintentos con backoff exponencial y jitter (5 por defecto, máximo 64 s, respetando `Retry-After`) para 429, 5xx, errores de red y 403 `rateLimitExceeded`/`userRateLimitExceeded`. Un 403 de permisos no se reintenta. Ante un 401 se renueva el token una vez.

### Estados y reglas de seguridad de la biblioteca

| Estado | Significado | Quién lo asigna |
|---|---|---|
| `available` | Visto en Drive | Sincronización |
| `unavailable` | La carpeta raíz está en la papelera, ya no existe o es inaccesible | Sincronización (reversible) |
| `missing` | Potencialmente eliminado: no visto tras un recorrido **completo y sin errores**, o salió de las carpetas según la Changes API | Sincronización (reversible) |
| `trashed` | En la papelera de Drive | Sincronización |
| `deleted` | Eliminación **confirmada**; oculta por defecto | Solo `POST /api/folders/{id}/confirm-missing?confirm=true`, que revalida cada archivo en Drive (404 o papelera) |

**Nunca se borran registros** por errores de autenticación, red, cuota, permisos de subcarpetas (resultado `partial`), cancelación o fallo. Quitar una carpeta (`DELETE …?confirm=true`, con diálogo de confirmación en la interfaz) elimina sus registros locales, nunca archivos de Drive, y conserva el historial de escaneos.

Las pistas `missing`, `trashed` y `deleted` se excluyen de las consultas normales y de la cola automática; sus registros se conservan y se pueden consultar con el filtro explícito de disponibilidad. Al cargar metadatos de una cola ya guardada, las entradas en esos estados también se retiran de esa cola. Si un stream viejo devuelve `410` antes de cargar esos metadatos, el reproductor retira esa entrada y continúa con la siguiente.

## 7. Preparación de metadatos y portadas (Entrega C)

La Drive API no lee etiquetas: hace falta Mutagen sobre el contenido. Arquitectura preparada:

- `RangeFile` (`services/metadata/range_reader.py`): objeto tipo archivo con `seek`/`read` que solo pide a Drive (`alt=media` + `Range`) los bloques de 64 KiB que Mutagen toca, con caché por bloque y **presupuesto máximo** de bytes (8 MiB por defecto; si se supera, error controlado).
- `read_metadata` (`services/metadata/reader.py`): título, artista, artista del álbum, álbum, género, año, duración, bitrate, frecuencia de muestreo y portada incrustada (APIC o PICTURE).
- **Pruebas reales con archivos sintéticos**: el MP3 (ID3v2 + portada) se lee descargando menos de la mitad del archivo; el FLAC (Vorbis comments + PICTURE) se lee descargando menos del 10 %. Un MP3 con una portada mayor que el presupuesto se corta de forma controlada.
- **Los primeros bytes no siempre bastan**: ID3v1 y APE están al final, en MP4/M4A el átomo `moov` puede estar al final, las portadas grandes amplían el rango necesario y la duración precisa de un MP3 VBR sin cabecera Xing exige más lectura. Por eso se usa lectura perezosa por bloques y no un prefijo fijo.
- Pendiente para la Entrega C: el servicio de lotes (concurrencia limitada, reintentos y respeto de cuotas), escribir los resultados en `tracks` (`enrichment_state=enriched|error`, `metadata_error`) y las portadas en `/data/cache`. **No se descargan archivos completos de forma masiva.**

## 8. Contrato de streaming (Entrega D)

`GET /api/tracks/{id}/stream` ya responde, pero **no hay controles de reproducción** (el reproductor sigue marcado como Entrega D):

- Solo acepta IDs de canciones registradas. No admite rutas ni IDs de Drive arbitrarios.
- `Range: bytes=a-b` / `bytes=a-` / `bytes=-n` → **206** con `Content-Range`, `Accept-Ranges: bytes` y `Content-Length`. Sin `Range` → 200. Rangos múltiples o fuera de límites → **416**.
- `401` si la autorización caducó, `404` si la canción no existe, `410` si está `missing`, `trashed` o `deleted`, y `502`/`429` para errores de Drive.
- Streaming progresivo en bloques de 64 KiB. Si el cliente corta la conexión (seek o cancelación), se cierra la respuesta de Drive.
- Los tokens se quedan en el backend; el navegador solo ve `/api/...`.
- Pendiente para la Entrega D: caché de bloques en disco con límite de tamaño, renovación del token a mitad de una descarga larga y pruebas con `<audio>` real.

## 9. API

| Método y ruta | Descripción |
|---|---|
| `GET /api/health` | Público. Estado y revisión del esquema; los conteos solo para la sesión actual |
| `GET /api/auth/providers` | Perfiles OAuth disponibles o pendientes, scope y texto de permisos (sin secretos) |
| `GET /api/auth/session` | `{authenticated, account}` |
| `GET /api/auth/google/start?profile=&mode=login|switch|pick` | 302 a Google (PKCE + state + cookie) |
| `GET /api/auth/google/callback` · `POST /api/auth/google/complete` | Canje del código, creación de la sesión y registro de lo elegido en el Picker |
| `POST /api/auth/logout` · `POST /api/auth/disconnect` · `DELETE /api/auth/account?confirm=true` | Cerrar sesión · revocar y borrar tokens · borrar todos los datos locales de la cuenta |
| `GET /api/drive/folders?parent=root` | Explorador de carpetas (solo modo `full`; IDs validados `^[A-Za-z0-9_-]+$`) |
| `GET/POST /api/folders` · `PATCH/DELETE /api/folders/{id}` | Carpetas raíz. `DELETE` exige `confirm=true` |
| `POST /api/folders/{id}/confirm-missing?confirm=true` | Confirmación explícita de eliminaciones (revalida en Drive) |
| `POST /api/scans` `{mode: incremental|full, folder_id?}` | Inicia una sincronización (202). 409 si ya hay una o falta la conexión |
| `GET /api/scans/current` · `POST /api/scans/current/cancel` · `GET /api/scans` | Progreso, cancelación e historial |
| `GET /api/tracks` | Paginación (`offset`, `limit≤500`), `sort` (lista blanca) y `order`, `q`, `artist`, `album`, `genre`, `format[]`, `availability[]`, `metadata[]`, `modified_from/to` (ISO 8601 con zona), `duration_min/max` (s), `folder_id` |
| `GET /api/tracks/{id}` · `GET /api/tracks/{id}/stream` | Detalle y streaming |
| `GET /api/library/stats` · `GET /api/library/filter-options` | Estadísticas y valores para los filtros |
| `GET/PUT /api/preferences/{key}` | Claves permitidas: `library.table`, `library.filters`, `ui.appearance` (JSON ≤ 32 KiB) |

Todos los endpoints de biblioteca exigen una sesión (401 `auth_required` si no la hay) y operan solo sobre la cuenta de esa sesión. Las peticiones que modifican estado requieren `X-Nezzen-CSRF: 1`. Toda la validación usa Pydantic. No existe ningún endpoint de lectura de archivos arbitrarios.

## 10. Base de datos

`/data/nezzen_v2.db` (volumen `nezzen_data`). Alembic se aplica al arrancar (nunca `create_all`; nunca se recrea la base).

- `0001` (Entrega A): `app_settings`, `music_folders`, `tracks`.
- `0003` (autenticación): `accounts`, `auth_sessions` y `user_preferences`, `account_id` en las tablas de biblioteca y restricciones únicas por cuenta. `drive_folder_nodes` se recrea (es una caché).
- `0002` (Entrega B): reconstruye `music_folders` y `tracks` copiando los datos (SQLite no permite quitar los `UNIQUE` sin nombre de 0001). Los registros de la Entrega A se conservan como `source='local_legacy'`. Añade `drive_folder_nodes` (subcarpetas conocidas para ubicar cambios), `scans`, índices de orden y filtro (incluidos `COLLATE NOCASE`) y `search_text` normalizado. El *downgrade* no está soportado: restaurar desde una copia de seguridad del volumen.
- Las fechas se guardan en UTC y la API las devuelve **siempre con zona horaria** (tipo `UTCDateTime`), así que el navegador no las interpreta como hora local. Los filtros con offset (`-05:00`) se convierten a UTC.
- La ordenación y la paginación se ejecutan en SQLite: las fechas como fechas, la duración como entero y el texto sin distinguir mayúsculas, con nulos al final y desempate estable por ID.

### Evaluación de FTS5

Medido en el contenedor con **50 000 pistas sintéticas** (mediana de 5 ejecuciones, páginas de 200):

| Consulta | Tiempo |
|---|---|
| Sin filtro, orden por modificación | 2,9 ms |
| Orden por duración | 3,9 ms |
| Orden por título, `offset=40000` | 83 ms |
| Búsqueda de 1 término (11 311 resultados) | 13 ms |
| Búsqueda de 2 términos | 15 ms |
| Búsqueda sin resultados (recorrido completo) | 25 ms |

**Decisión: no usar FTS5 todavía.** `LIKE` sobre `search_text` (minúsculas, sin acentos: «cancion» encuentra «Canción»; comodines escapados; hasta 8 términos combinados con AND) responde en menos de 26 ms con 50 000 canciones y busca subcadenas. FTS5 solo busca tokens o prefijos y, con tablas de contenido externo, depende de `rowid`, que `VACUUM` puede reasignar en tablas sin `INTEGER PRIMARY KEY` (aquí los ID son UUID), lo que obligaría a mantener una clave numérica y triggers de sincronización. Se reconsiderará por encima de ~200 000 canciones o si se necesita ranking por relevancia.

## 11. Interfaz

- **Todas las canciones**: TanStack Table + TanStack Virtual. Solo se renderizan las filas visibles (más un margen) y solo se piden a SQLite las **páginas visibles** de 200 filas, así que se puede saltar a cualquier punto de una biblioteca grande. Columnas: portada (miniatura genérica, nunca una portada simulada), título (marcado «provisional · nombre de archivo» mientras no haya etiquetas), artista, álbum, duración, género, año, modificado, incorporado, formato, tamaño y estado. Por defecto se ordena por **modificado, más reciente primero**. Se puede ordenar al pulsar el encabezado, mostrar/ocultar, reordenar (arrastrando el encabezado o con el menú «Columnas»), redimensionar (borde del encabezado; doble clic para restablecer), restaurar valores por defecto y seleccionar (clic, Ctrl+clic, Mayús+clic, casilla, barra de selección). El menú contextual permite ver detalles, copiar el título y copiar el nombre de archivo; «Reproducir» aparece deshabilitado (Entrega D). El panel derecho muestra los detalles reales de la canción.
- **Búsqueda** en la barra superior (debounce de 250 ms) y **filtros combinables**: artista, álbum, género, formato, rango de fecha de modificación, rango de duración, disponibilidad y estado de metadatos. Incluye un contador de resultados y «Limpiar filtros».
- **Preferencias persistentes en SQLite** (`library.table`, `library.filters`, `ui.appearance`), cargadas al iniciar y guardadas con debounce. La apariencia se copia también en `localStorage` para pintar al instante (§14).
- **Bienvenida** (sin sesión): «Continuar con Google», explicación del permiso solicitado, política de privacidad, estado *pendiente* de Community y errores o cancelación. **Menú de cuenta**: cambiar de cuenta, cerrar sesión, desconectar y revocar, eliminar datos locales.
- **Carpetas**: cuenta conectada y modo de permiso, explorador de carpetas (modo `full`) o «Elegir en Google Drive» (modo Picker) y lista de carpetas (canciones, no disponibles, último escaneo, habilitar, sincronización completa y quitar con confirmación).
- **Indicador de sincronización** en la barra superior con progreso, errores y cancelación.
- **Responsive**: verificado a 1440, 768 y 390 px (a 390 px los filtros se desplazan horizontalmente y la tabla tiene scroll propio).

## 12. Pruebas ejecutadas

| Suite | Resultado |
|---|---|
| Backend `pytest` (en el contenedor), versión con cuentas | **104 pasadas**. Incluye `test_auth.py`: perfiles Community/Developer (pendiente, inválido, por defecto), PKCE/state/cookie, `select_account`, Picker (`drive.file` + `trigger_onepick`), cliente público sin secreto, cookie de sesión HttpOnly con hash en SQLite, state de un solo uso, state falsificado, otro navegador, verifier incorrecto, scope no concedido, cancelación, relay con CSRF, refresh e `invalid_grant`, sesión falsificada o caducada, logout, desconexión, borrado de datos, ausencia de tokens en los logs, CSRF (cabecera y Origin), **aislamiento entre cuentas** (listados, ID directos, streaming, carpetas, sincronizaciones, preferencias y token correcto por cuenta), Picker con carpetas y archivos y cuenta distinta en modo pick, y reclamación de datos heredados solo por el correo coincidente. |
| Backend `pytest`, Entrega B (antes de las cuentas) | **87 pasadas**: OAuth (PKCE, state de un solo uso, cookie de otro navegador, verifier incorrecto, scope denegado, consentimiento rechazado, refresh, `invalid_grant`, revocación, permisos 0600, tokens ausentes de las respuestas), cliente Drive (paginación, `fields`, reintentos 429/500/503/403-cuota/red con backoff creciente, `Retry-After`, límite de reintentos, 403 sin reintento, 401 → refresh, cancelación, rangos), sincronización (extensión frente a MIME, sin descargas, idempotencia, archivo con dos padres, raíces anidadas, Changes API, token que no avanza tras un error, `missing` solo tras un recorrido completo, `partial` con subcarpeta ilegible, sin marcados ante 503/429/red/401, raíz en papelera → `unavailable`, cancelación, un solo trabajo a la vez, confirmación de eliminaciones, quitar carpeta con confirmación, 40 archivos en 6 páginas, escaneos interrumpidos), biblioteca (orden por fecha/duración/título, nulos al final, paginación, búsqueda sin acentos, escape de comodines e inyección, filtros combinados, parámetros inválidos → 422, estadísticas, preferencias con lista blanca y límite de tamaño, streaming 206/416/401/404/410, ausencia de endpoints arbitrarios, fechas con zona), migraciones (0001 con datos → 0002 sin pérdidas, idempotencia), seguridad (`Host` ajeno → 400, CORS) y metadatos por rangos (MP3/FLAC, presupuesto) |
| Frontend `vitest`, versión con cuentas | **27 pasadas**. Añade: bienvenida con permisos y privacidad sin login falso, botón deshabilitado con Community pendiente, Community por defecto con aviso de verificación, cancelación, relay de `code`/`state`, menú de cuenta (cambiar de cuenta, cerrar sesión), eliminar datos con confirmación, 401 → bienvenida y Carpetas en modo completo o Picker. |
| Frontend `vitest`, Entrega B | **21 pasadas**: shell; estado vacío; carga; filas reales con miniatura genérica; virtualización (5 000 filas → menos de 80 en el DOM, `aria-rowcount` correcto, páginas de 200); orden por defecto y orden en el servidor; mostrar, ocultar y restaurar columnas con guardado en el backend; reordenar; restaurar preferencias al iniciar; selección con clic, Mayús y Ctrl y panel de detalles; búsqueda con debounce (una sola petición) y contador; filtro de formato; error de carga; Drive sin configurar; conectar como navegación; carpetas con confirmación; aviso de OAuth |
| `tsc -b`, `oxlint`, `vite build` | Sin errores (avisos informativos: tamaño del bundle; TanStack Table no es memoizable por React Compiler) |
| Docker | Build ✅ · healthchecks ✅ · proxy `/api` ✅ · HMR ✅ · reload ✅ · persistencia ✅ · acceso desde Windows ✅ · bind solo en loopback ✅ · `Host` ajeno → 400 ✅ |
| QA visual | Edge headless (Windows) a 1440, 768 y 390 px reales con 3 000 pistas sintéticas en una instancia aislada (no se usó el volumen persistente). Se corrigieron desbordes en móvil y un `clientPort` de HMR fijo. Sin errores de consola. |

No se usó música ni ninguna cuenta personal en las pruebas automatizadas.

## 13. Entrega C — Metadatos y portadas

**Estado:** implementación terminada y probada con archivos sintéticos (MP3, FLAC y WAV generados en las pruebas) contra Google simulado. **No validada con Google real ni con música real** ([REAL_VALIDATION.md](REAL_VALIDATION.md), fase 3).

### Flujo

1. El usuario pide **«Obtener información»**: de una canción, de las seleccionadas, de un álbum (por etiqueta) o de una carpeta de Drive si aún no hay etiqueta de álbum. Desde React: menú contextual, panel de detalles e indicador ✨. **Nunca se procesa la biblioteca completa automáticamente.** La sincronización no descarga audio (hay una prueba que lo verifica). Tope de 1 000 canciones por lote.
2. `EnrichmentManager` (`services/enrichment`) procesa con **concurrencia limitada** (`NEZZEN_ENRICH_CONCURRENCY`, 3 por defecto), progreso y **cancelación**.
3. Por canción, si su **huella** no cambió desde el último enriquecimiento, se omite (cuenta como «Sin cambios») y no se lee nada. La huella es el `md5Checksum` de Drive o, si no existe, tamaño y fecha.
4. Lectura parcial: `RangeFile` pide a Drive bloques de 64 KiB (`alt=media` + `Range`, con caché de bloques por archivo) solo donde Mutagen hace `seek`/`read`. **Presupuesto por archivo**: `NEZZEN_ENRICH_MAX_BYTES_PER_FILE` (8 MiB).
5. **Detección de Range ignorado**: si Drive responde 200 en lugar de 206, o un `Content-Range` incoherente, se lee como máximo lo pedido, se **corta la conexión** y la canción queda `needs_authorization`. Igual si se supera el presupuesto. **No se descarga nada completo** hasta que el usuario pulsa *Autorizar descarga* (`allow_large`), con tope `NEZZEN_ENRICH_MAX_FULL_DOWNLOAD` (300 MiB).
6. Se guarda en SQLite lo que exista en las etiquetas: título, artista, artista del álbum, álbum, género, año, pista y total, disco y total, duración, bitrate, frecuencia, profundidad de bits, canales y códec. **Etiqueta ausente = campo vacío.** El título sigue siendo el nombre de archivo (`title_from_tags=false`) si no hay etiqueta de título. Nunca se deduce el artista del nombre.
7. **Errores**: archivo corrupto, sin permiso (403) o no encontrado → `error` con mensaje y el lote continúa. Autorización revocada → se detiene el lote sin tocar el resto. Token caducado → se renueva solo.
8. Si el archivo cambió **durante** la lectura, no se guarda nada; se reintentará.

### Formatos y ubicación de los metadatos

| Formato | Dónde están | Notas |
|---|---|---|
| MP3 | ID3v2 al inicio (APIC = portada), ID3v1/APE al final, Xing/VBRI para la duración | Portadas grandes pueden superar el presupuesto → autorización |
| FLAC | Bloques METADATA tras `fLaC` (STREAMINFO, VORBIS_COMMENT, PICTURE) | Profundidad de bits y duración exacta desde STREAMINFO |
| M4A/AAC (MP4) | Átomo `moov` (ilst, `covr`), al inicio o al **final** | `RangeFile` hace `seek` al final sin descargar el resto |
| OGG/OPUS | Comentarios en el 2.º paquete, `METADATA_BLOCK_PICTURE` en base64 | La duración exige leer la última página |
| WAV | Chunks RIFF (`fmt`, `LIST`, `id3`) | Profundidad de bits real |
| AAC (ADTS) | Sin etiquetas estándar | Solo datos técnicos |

### Portadas

- **Caché direccionada por contenido** por cuenta: `/data/cache/artwork/<account_id>/<aa>/<sha256>-{thumb,large}.webp`. Pillow valida la imagen, rechaza imágenes de más de 40 MP y genera WebP de 96 px (tabla) y 640 px (panel). Las pistas de un mismo álbum comparten archivo.
- **Invalidación:** al re-enriquecer un archivo modificado cambia `artwork_hash`. Las imágenes huérfanas se eliminan al terminar cada lote. Al borrar los datos de una cuenta se borra su caché de portadas.
- `GET /api/tracks/{id}/artwork?size=thumb|large`: solo la cuenta propietaria; `Cache-Control: immutable` (la URL lleva `v=<hash>`).
- React: `<img loading="lazy">` solo en las filas virtualizadas visibles (en la QA, 16 peticiones para una vista con unas 270 canciones con portada). Si falla la carga o no hay imagen → miniatura genérica.

### API

| Método y ruta | Descripción |
|---|---|
| `POST /api/enrichment` `{track_ids | album:{album, album_artist?} | folder_parent_id, force?, allow_large?}` | Inicia un lote (202). 409 si Drive no está conectado o ya hay un lote |
| `GET /api/enrichment/current` · `POST /api/enrichment/current/cancel` | Progreso (`done/total`, actualizadas, sin cambios, errores, bytes leídos, `needs_authorization`, `updated_ids`) y cancelación |
| `GET /api/tracks/{id}/artwork?size=` | Portada en caché |

### Interfaz

- **Filas:** portada real, «Requiere autorización» en azul y columnas opcionales N.º, Bitrate y Frecuencia/bits. Se actualizan sin recargar: al recibir `updated_ids` solo se reconsultan las páginas visibles.
- **Panel de detalles:** portada grande, «nombre de archivo ~~tachado~~ → título de las etiquetas», pista y disco, línea de audio, bytes leídos y botones *Obtener información*, *Volver a leer etiquetas* y *Autorizar descarga (X MB)*.
- **Indicador ✨:** barra de progreso, contadores, errores, cancelación y autorización explícita con el tamaño total.

### Pruebas

- **Backend: 22 pruebas nuevas** (126 en total):
  - Formatos: MP3 ID3 + portada, FLAC Vorbis + PICTURE, WAV de 24 bits, archivo sin etiquetas, archivo corrupto.
  - Lectura y límites: Range ignorado (bytes consumidos medidos con un stream contador) y autorización posterior, presupuesto y tope de descarga completa, respuestas 206 con `Content-Range` incoherente o con cuerpo de más.
  - Caché e invalidación: omisión por huella, `force`, invalidación al cambiar el archivo y limpieza de portadas huérfanas, renombrado tras enriquecer.
  - Ámbitos y control: álbum y carpeta, validación de ámbito, cancelación.
  - Errores de acceso: 403, token caducado, autorización revocada, Drive desconectado.
  - Cuentas: aislamiento (enriquecimiento y portadas), borrado de la caché con la cuenta, ausencia de enriquecimiento automático.
- **Frontend: 6 pruebas nuevas** (33 en total): portada real con carga diferida y respaldo, menú contextual (una, seleccionadas, álbum), progreso y cancelación, autorización explícita, panel con la diferencia de título y los datos técnicos, actualización de filas.

## 14. Enriquecimiento automático y rediseño Dark Glass

### Cola automática (`services/enrichment/auto.py`)

Hay una cola por cuenta. Reutiliza la misma lógica por canción que los trabajos manuales: lectura por rangos con 8 MiB por archivo, huella y portadas.

| Prioridad | Origen |
|---|---|
| `high` | Filas visibles en la tabla (sin el margen de overscan, con debounce al dejar de desplazarse), canción abierta en el panel de detalles |
| `medium` | Canciones recién incorporadas por la última sincronización, canciones cargadas al filtrar por artista o álbum |
| `low` | Resto de pendientes, solo si «Completar el resto en segundo plano» está activo |

- **Cuándo se llena la cola:**
  - al terminar cada sincronización (`ScanManager.on_finished`);
  - en la primera consulta de estado tras arrancar el backend, que encola las pendientes guardadas.
- **Duplicados y prioridades:** una canción ocupa un solo puesto y volver a encolarla solo puede subir su prioridad. Al desplazarse, las que dejan de verse bajan a `low`.
- **Lecturas simultáneas:** un conjunto `inflight` compartido con los trabajos manuales impide leer la misma canción dos veces a la vez.
- **Límites:**
  - concurrencia de 2 (`NEZZEN_ENRICH_AUTO_CONCURRENCY`);
  - **presupuesto de transferencia por sesión** de 256 MiB (`NEZZEN_ENRICH_SESSION_BUDGET`), que cuenta también los bytes de las lecturas fallidas mediante `DriveClient.media_bytes`. Al agotarse, la cola se pausa (`budget`) y solo continúa si el usuario pulsa «Continuar».
- **Errores:**
  - reintentos con backoff dentro del cliente de Drive (429 y 5xx);
  - tras 5 fallos seguidos de la API, espera exponencial de 30 s a 600 s;
  - los archivos ilegibles no cuentan para esa espera;
  - si la autorización caduca o se revoca, la cola se pausa (`auth`).
- **Archivos que habría que descargar completos:** la cola nunca usa `allow_large`. Esos archivos quedan en «Requiere autorización» y se autorizan individualmente o por lote, viendo antes la lista y el volumen. Se respeta el tope de 300 MiB por archivo.
- **Controles y preferencias:**
  - pausar, reanudar y vaciar la cola;
  - preferencia `enrichment.auto` por cuenta: desactivar todo o solo el segundo plano;
  - interruptor global `NEZZEN_ENRICH_AUTO`;
  - al cerrar sesión, desconectar o borrar la cuenta, la cola se descarta.

**API:**
- `GET /api/enrichment/auto?since=<cursor>`: estado, contadores e IDs actualizados desde el cursor.
- `POST /api/enrichment/auto/prioritize`, `POST /api/enrichment/auto/{pause|resume|cancel}`, `PUT /api/enrichment/auto/settings`.
- `GET /api/enrichment/needs-authorization`.
- `GET /api/tracks/by-ids`.

**Actualización en React:** sondeo adaptativo cada 1,5 s con trabajo pendiente y cada 15 s en reposo.
- El cursor evita repetir filas. Las filas cambiadas se piden con `by-ids` y se sustituyen en la caché de TanStack Query (`setQueriesData`), así que **no se recargan páginas**.
- Totales y filtros se refrescan como mucho cada 10 s.
- Se descartaron SSE y WebSocket: el backend es síncrono, el proxy de Vite añade complejidad y el cursor ya evita transferir datos repetidos.

### Rediseño visual

- **Tokens** (`styles/index.css`):
  - tres temas: vidrio oscuro, vidrio claro y alto contraste. El alto contraste usa superficies opacas y desactiva el desenfoque;
  - el vidrio (`.nz-glass`, `.nz-glass-strong`) solo se aplica a contenedores (barras, paneles, menús, diálogos), **nunca a las filas**, que usan color plano para el hover y la selección;
  - si el navegador no admite `backdrop-filter`, se usa una superficie opaca.
- **Fondo ambiental:** dos gradientes estáticos. El tono sale de la miniatura en caché, con un promedio ponderado por saturación y croma limitado, y se interpola con `@property`. Las portadas grises no tiñen el fondo. Respeta `prefers-reduced-motion`.
- **Preferencias** (`ui.appearance` en SQLite y `localStorage` para pintar al instante): tema, acento (6), desenfoque (4 niveles), transparencia (3), densidad de tabla (42, 52 o 62 px), fondo ambiental y barra lateral y panel visibles. Se validan al cargarlas.
- **Animaciones:** fundido del título solo cuando cambia con la fila montada (no al desplazarse) y fundido de portadas solo si no estaban ya en caché. Lo demás son transiciones CSS; `motion` se limita a los estados vacíos.
- **Reproductor:** estructura definitiva con los controles deshabilitados y rotulados, sin simular reproducción (Entrega D).

### Pruebas añadidas

- **Backend:** 16 en `test_auto_enrich.py` (144 en total):
  - enriquecimiento tras sincronizar, prioridad de las visibles, degradación al desplazarse, cola sin duplicados;
  - pausa, reanudación y vaciado; presupuesto por sesión; Range ignorado → autorización sin descarga completa;
  - archivos sin etiquetas ni portada, caché persistente tras reiniciar (sin lecturas nuevas), invalidación al cambiar el archivo;
  - desactivación persistente, segundo plano desactivado, backoff ante 503 repetidos, aislamiento de cuentas, validación de prioridad.
- **Frontend:** 14 en `AutoEnrich.test.tsx` (47 en total):
  - prioridad de las visibles y de la canción en el panel, actualización selectiva sin recargar páginas;
  - centro de estado (contadores, pausa y vaciado), desactivación, autorización por lote con exclusión por tope;
  - tema, densidad, desenfoque y fondo con guardado en la cuenta, apariencia restaurada desde SQLite, saneado de preferencias, paneles;
  - color ambiental (azul, rojizo, grises), virtualización con 5 000 filas, nombres accesibles.
- **QA visual:** Edge sin interfaz controlado por CDP, con 400 pistas sintéticas en una instancia aislada.
  - Anchos: 1440, 1024, 768 y 390 px reales, más los tres temas, el centro de metadatos, el diálogo de apariencia y la navegación móvil.
  - Corregido: texto del reproductor aplastado a 768 px, anillo del acento recortado, etiqueta «Al día» con pendientes.
  - Sin errores de consola ni desborde horizontal.

## 15. Entrega D — Reproductor

### Streaming (`GET /api/tracks/{id}/stream`)

- **Endpoint asíncrono:** abre la conexión con Drive en un hilo y reenvía bloques de 64 KiB. **Nunca carga el archivo entero en memoria** y el cuerpo nunca supera el `Content-Length` anunciado.
- **Rangos:** acepta un único rango (`bytes=a-b`, `a-` o `-n`) y responde 206 con `Content-Range` y `Content-Length` exactos.
  - Rango vacío, múltiple o fuera del archivo: 416 con `Content-Range: bytes */tamaño`.
  - Sin rango: 200 completo.
  - Si Drive ignorara `Range`, se responde 200 completo y nunca un 206 con contenido incorrecto.
- **Cancelación:** `_ClosingStreamingResponse` cierra la conexión con Drive al terminar la respuesta por cualquier motivo.
  - Si el navegador se desconecta mientras se envía un bloque (al cambiar de canción o al hacer seek), Starlette cancela la tarea fuera del generador; un `finally` dentro del generador no basta.
  - Ese cierre es síncrono a propósito, porque un `await` bajo cancelación también se cancelaría.
- **Errores y seguridad:**
  - el access token caducado se renueva solo;
  - autorización revocada → 401 `drive_auth_required`;
  - 403/404 de Drive → 403/404;
  - 5xx o error de red → 502;
  - canción de otra cuenta → 404;
  - `Cache-Control: private, no-store` y `X-Content-Type-Options: nosniff`.
- **Sin transcodificación:** el navegador recibe el archivo original. El frontend comprueba `canPlayType` antes de reproducir y avisa si el formato no es compatible.

### Reproductor (frontend, `features/player/`)

- **`playerStore`** (Zustand): cola, canción actual, orden aleatorio, repetición, volumen, velocidades y peticiones de seek.
  - **La cola guarda sus propias instantáneas de canciones** y no depende de la biblioteca, los filtros, la búsqueda, la selección ni la vista.
  - Solo cambia con acciones explícitas: reproducir ahora (inserta tras la actual), a continuación, añadir al final, **reemplazar** (la única que sustituye la cola), quitar, reordenar y limpiar.
  - Cada entrada tiene su propio `uid`, así que la misma canción puede estar dos veces.
- **`AudioEngine`:** **un único `<audio>`** para toda la aplicación, montado en el Shell.
  - Al cambiar de canción cambia `src`; el navegador aborta la petición anterior y el backend cierra Drive.
  - El seek lo resuelve el navegador pidiendo un nuevo rango.
  - Los errores se diagnostican pidiendo un byte al backend, que devuelve el motivo (autorización, no encontrado, cuota, red o códec).
  - Tras un error, el botón vuelve a «Reproducir» y pulsarlo **reintenta** (`reloadNonce`).
  - Integra Media Session (teclas multimedia y metadatos del sistema).
- **Controles:** reproducir, pausar, detener, anterior (tras 3 s vuelve al inicio), siguiente, seek, tiempo transcurrido y total, volumen, silencio, repetir canción, repetir cola (en aleatorio con un orden nuevo), aleatorio, indicador de carga y errores.
- **Atajos de teclado:** Espacio, ←/→ (±5 s), Mayús+←/→ (anterior/siguiente), ↑/↓ (volumen), M, S y R. Se ignoran al escribir y dentro de menús o diálogos.
- **Velocidad:** velocidad predeterminada global y velocidad **por canción** (de 0,5× a 2,0×), que se aplica sola al reproducir esa canción. Opciones «usar la predeterminada» y «restaurar 1,0×»; `preservesPitch = true`.
- **Persistencia por cuenta en SQLite:**
  - claves `player.queue` (hasta 1 MiB), `player.settings` y `player.speeds` (hasta 2 000 canciones);
  - al restaurar se recuperan la cola, la canción y la posición, **sin reproducir automáticamente**;
  - al cerrar sesión o cambiar de cuenta, el Shell se desmonta (`key` = cuenta) y la cola se vacía de memoria.
- **Interfaz:**
  - canción actual con ecualizador en la tabla;
  - doble clic para «Reproducir ahora» y menú contextual con las acciones de cola (también para la selección);
  - pestañas «Detalles | Cola» en el panel lateral;
  - por debajo de 1024 px, detalles y cola en un **drawer** accesible (desde abajo en móvil, a la derecha en tableta) y reproductor compacto con el progreso a lo ancho.

### Ajustes de producto

- **«Completar metadatos de toda mi biblioteca»:**
  - muestra antes las canciones pendientes y la transferencia estimada (pendientes × media leída por canción) y pide **confirmación** (`POST /api/enrichment/auto/complete` con `confirm: true`);
  - procesa sin el presupuesto de sesión, con la misma concurrencia, backoff y regla de autorización para descargas completas;
  - el progreso se guarda por canción y no se reprocesan las completadas;
  - el modo se recuerda tras reiniciar, se desactiva solo al terminar y también al vaciar la cola.
- **Fondo ambiental:** desactivado, suave, medio o intenso, guardado por cuenta. Las preferencias antiguas en booleano se migran; el alto contraste lo desactiva.

### Pruebas añadidas

- **Backend: 22 más (166 en total).**
  - `test_stream.py` (19):
    - rangos y seek con bytes exactos, recorte del final, 416 en 5 variantes, FLAC como `audio/flac`, Drive que ignora `Range`;
    - renovación del token caducado, autorización revocada sin filtrar tokens, 403/404/503 y error de red;
    - aislamiento entre cuentas, cambio rápido de canción (15 conexiones abiertas y 15 cerradas);
    - **cancelación real por ASGI** (el navegador se desconecta, se cierra Drive y se leen menos de 1/4 de los bytes) y streaming sin acumular el archivo.
  - `test_auto_enrich.py` (3 más): confirmación, presupuesto, reinicio y vaciado del modo «completar», y límites de las preferencias del reproductor.
- **Frontend: 22 más (69 en total).**
  - `Player.test.tsx` (21):
    - instancia única de audio, controles, seek, volumen y silencio, atajos;
    - errores de Google y de red con reintento, formato no compatible;
    - **la cola no cambia al buscar, filtrar, ordenar, seleccionar ni navegar**;
    - menú contextual y reemplazo explícito, panel de cola;
    - lógica de la cola (reproducir ahora, repetición, aleatorio, quitar, reordenar, anterior, duplicados);
    - velocidad por canción, persistencia y restauración sin reproducir, vaciado al cerrar sesión, drawer responsive.
  - `AutoEnrich.test.tsx`: confirmación del modo «completar» e intensidad del fondo ambiental con migración.

### Validación real (autorizada) con Google Drive

- **Canciones probadas:** 2 MP3 (3,2 y 4,3 MiB) y 1 FLAC (20,6 MiB) de la biblioteca real. Se usó una sesión local temporal, borrada al terminar, y las preferencias tocadas por la prueba se restauraron.
- **HTTP a través del proxy de Vite:**
  - 206 con `Content-Range` exacto, `audio/mpeg` y `audio/flac`, cabeceras `ID3` y `fLaC`;
  - seek a la mitad en 0,5–0,8 s, sufijo, 416 fuera del archivo y `bytes=0-` cancelado tras 200 KB.
- **Edge 155 y Chrome 155 sin interfaz:**
  - los tres archivos se reproducen (inicio en 0,8–1,1 s) y el seek a la mitad funciona: instantáneo en MP3 y 2,2–2,6 s en FLAC;
  - flujo de interfaz completo: doble clic, búsqueda sin resultados, cambio de orden y de vista, y **la misma canción sigue sonando con la cola intacta**;
  - restauración de la cola en otro navegador sin reproducir sola.
- **Formatos que admiten estos navegadores** (`canPlayType`): MP3 y FLAC `probably`, Opus `probably`, M4A `maybe`. Solo **MP3 y FLAC** se han reproducido con archivos reales.

## 16. Limitaciones y riesgos pendientes

- **Community pendiente**: requiere el registro, las pruebas y la verificación de Google por parte del mantenedor ([OAUTH_DESIGN.md](OAUTH_DESIGN.md) §4).
- **Validado con una cuenta real** (modo Developer, `drive.readonly`): inicio de sesión, sincronización de «música» con subcarpetas (4 381 canciones) y enriquecimiento automático con portadas reales (primeras ~245 canciones, ~350 KB leídos de media por archivo de ~8 MB). Pendiente: refresh tras 1 hora, cuotas con la biblioteca completa y el comportamiento al agotar el presupuesto de la sesión.
- **`drive.file` + Picker**: comprobado con Google real que elegir una carpeta **no** da acceso a su contenido. Se conserva como alternativa (`picker`) para archivos sueltos.
- En **Testing**, el refresh token caduca a los 7 días: hay que reconectar periódicamente.
- **Unidades compartidas**: el cliente envía `supportsAllDrives`, pero el explorador solo recorre *Mi unidad* y la Changes API solo se consulta para el espacio del usuario (`spaces=drive`), sin `driveId`.
- **«Compartido conmigo»** no aparece en el explorador.
- Los filtros de duración, artista, álbum y género solo tienen valores para las canciones ya enriquecidas. Con el presupuesto por defecto, una biblioteca grande se completa en varias sesiones.
- Un archivo cuya extensión no corresponde a su contenido (p. ej. un MP4 renombrado como `.flac`) queda «con error» y no se reintenta solo.
- **Reproducción:**
  - M4A (AAC sí; ALAC normalmente no en Chrome/Edge) y Opus no se han probado con archivos reales;
  - no hay transcodificación, así que un códec que el navegador no soporte se avisa y no suena;
  - el seek en FLAC tarda unos 2–3 s (Drive más la búsqueda de tramas FLAC);
  - sin crossfade, ecualizador ni reproducción sin pausas (gapless): fuera del alcance de la Entrega D;
  - E1 conserva IDs como snapshot de colección y orden; título, artista y portada se resuelven por ID y se actualizan con el enriquecimiento.
- **Entrega C con archivos reales**: Drive real respeta `Range` en los MP3 probados. Siguen sin observarse en la biblioteca real: etiquetas no estándar, portadas enormes y MP4 con `moov` al final.
- El `state` OAuth vive en memoria: si el backend se recarga a mitad del consentimiento, el callback falla y hay que pulsar *Conectar* otra vez.
- El token de cambios es global: tras mover una carpeta raíz dentro de Drive, conviene lanzar una sincronización completa de esa carpeta.
- El orden por texto con offsets muy profundos es más lento (~83 ms con 50 000 canciones); es aceptable, pero no está optimizado con paginación por cursor.
- `run.py` (inicio fuera de Docker, legado de la Entrega A) sigue en el repositorio, pero no forma parte del flujo V2.
