# Validación con Google real: paso a paso

Objetivo: conectar **tu** cuenta en modo Developer y verificar con una canción real que funcionan el inicio de sesión, el Picker, la sincronización y la lectura de metadatos y portada.

Reglas:

- **No compartas en el chat** el ID de cliente, el secreto, los tokens ni las URLs con `code=`. Todo se configura en tu `.env` local.
- Se empieza con **`drive.file` + Picker** (no sensible). **No se pasa a `drive.readonly` sin tu aprobación explícita.**
- Elige para la prueba **una carpeta pequeña** (2–5 canciones MP3/FLAC con portada). No hace falta tocar tu biblioteca completa.

## Fase 0 — Preparación (Google Cloud Console, ~10 min)

1. Entra en <https://console.cloud.google.com/> y crea un proyecto nuevo, por ejemplo `nezzen-dev`.
2. En *APIs y servicios → Biblioteca*, habilita **Google Drive API** y **Google Picker API**. El Picker de escritorio exige esta segunda API y [está en beta](https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker).
3. En *Google Auth Platform*:
   - **Branding:** nombre «Nezzen Music (dev)» y tu correo de soporte.
   - **Audience:** Externo, estado **Testing**. En *Test users*, añade tu cuenta de Google.
   - **Data access:** añade el scope `https://www.googleapis.com/auth/drive.file`.
4. En **Clients → Create client**, elige el tipo **App de escritorio** (Desktop app) con el nombre `nezzen-desktop-dev`. Copia el ID y el secreto **directamente a tu `.env`**, nunca al chat.

## Fase 1 — Configuración local

En WSL:

```sh
cd ~/nezzen_music
cp -n .env.example .env
nano .env
```

Contenido mínimo de `.env`:

```
NEZZEN_GOOGLE_CLIENT_ID=<tu-id>.apps.googleusercontent.com
NEZZEN_GOOGLE_CLIENT_SECRET=<secreto del cliente de escritorio>
NEZZEN_GOOGLE_CLIENT_TYPE=desktop
NEZZEN_GOOGLE_ACCESS_MODE=picker
# Los clientes de escritorio usan loopback; la raíz evita depender de que Google acepte una ruta:
NEZZEN_OAUTH_REDIRECT_URI=http://127.0.0.1:5173/
```

Arranca y comprueba:

```sh
docker compose up -d --build
curl -s http://127.0.0.1:5173/api/auth/providers | grep -o '"default_profile":"[a-z]*"'
# esperado: "default_profile":"developer"
```

## Fase 2 — Validación OAuth (en Edge o Chrome de Windows)

| # | Acción | Resultado esperado | Si falla, anota |
|---|---|---|---|
| 1 | Abre <http://127.0.0.1:5173> | Bienvenida con «Continuar con Google» y el permiso *«Acceder solo a los archivos y carpetas que elijas»* (`drive.file`) | — |
| 2 | Pulsa **Continuar con Google** | Pantalla de Google para elegir la cuenta, con el aviso de app no verificada (normal en Testing) y la pantalla de consentimiento | Texto exacto del error de Google, por ejemplo `redirect_uri_mismatch` o `invalid_request` |
| 3 | Acepta | Se abre el **Picker de Google**. Elige **una carpeta** con subcarpetas y, opcionalmente, un archivo suelto | Si el Picker no aparece: ¿está habilitada la Google Picker API? |
| 4 | Confirma | Vuelves a Nezzen con «Sesión iniciada con Google» y la vista **Carpetas** muestra lo elegido | Mensaje rojo de la bienvenida |
| 5 | Recarga la página (F5) | Sigues dentro: la sesión es persistente | — |
| 6 | `docker compose restart backend` y recarga | Sigues dentro, con la biblioteca intacta | — |
| 7 | Espera a que termine la sincronización (indicador de la barra superior) | Aparecen las canciones de la carpeta elegida | — |
| 8 | **Subcarpetas:** ¿aparecen las canciones de las subcarpetas o la sincronización queda «Parcial»? | Lo determina Google (se desconoce) | **Anótalo: es la pregunta clave sobre `drive.file`** |
| 9 | **Archivos nuevos:** sube una canción nueva a esa carpeta en Drive y pulsa **Actualizar** | ¿Aparece? | **Anótalo** |
| 10 | Menú de cuenta → **Cerrar sesión** y vuelve a entrar | Recuperas la misma biblioteca | — |

## Fase 3 — Metadatos y portada de una canción real (Entrega C)

1. En **Todas las canciones**, haz clic derecho sobre una canción con portada → **Obtener información de esta canción**.
2. En el indicador ✨ de la barra superior verás el progreso. Al terminar:
   - La fila muestra el **título real** y la **portada**.
   - En el panel derecho: portada grande, el cambio «nombre de archivo → título de las etiquetas», artista, álbum, pista y disco, y la línea de audio (códec, kbps, kHz y bits).
   - El campo «Leídos» indica cuántos datos se descargaron. Esperado: una fracción del archivo, no el archivo completo.
3. Repite la acción sobre la misma canción: debe contar como **«Sin cambios»** y no volver a descargar nada.
4. Si aparece **«Requiere autorización»**, Google no aceptó la lectura parcial o las etiquetas son demasiado grandes. Nezzen **no descarga nada** hasta que pulses *Autorizar descarga* (se muestra el tamaño). Anota en qué archivo ocurrió.

## Fase 4 — Errores y desconexión

| # | Acción | Esperado |
|---|---|---|
| 11 | Menú de cuenta → **Desconectar y revocar acceso** | Vuelves a la bienvenida. En <https://myaccount.google.com/permissions> ya no aparece la app |
| 12 | Vuelve a entrar | Pide consentimiento otra vez y recuperas la biblioteca |
| 13 | Opcional: revoca el acceso desde myaccount.google.com con Nezzen abierto y pulsa *Actualizar* | Aviso de autorización caducada o revocada, sin borrar canciones |
| 14 | Renovación de tokens: deja Nezzen 1 hora o más y vuelve a usar *Actualizar* u *Obtener información* | Funciona sin volver a iniciar sesión (renovación automática) |

> En Testing, Google invalida el refresh token **a los 7 días**: es normal que entonces pida volver a conectar.

## Qué enviarme después (sin datos sensibles)

- La tabla de las Fases 2–4 con ✅/❌ y los mensajes de error **sin** URLs, códigos ni tokens.
- Los resultados de los puntos **8** (subcarpetas) y **9** (archivos nuevos).
- Si la Fase 3 mostró título y portada reales, y los bytes leídos frente al tamaño del archivo.
- Opcional: `docker compose logs backend --since 30m | grep -iE "error|traceback"`. Los logs no contienen tokens, pero revísalos antes de compartirlos.

Con eso decidiremos si `drive.file` basta o si propongo **pedir tu aprobación** para probar `drive.readonly`.

## Resultado de la primera prueba real y paso al modo `full`

- **`drive.file` + Picker (probado con Google real):** el inicio de sesión y el Picker funcionan, pero al elegir una carpeta Google **no expone su contenido** (0 archivos). No sirve para una biblioteca por carpetas. Ahora Nezzen marca ese caso como «Parcial», con un aviso, en vez de «completada».
- **Decisión del usuario:** biblioteca completa con `drive.readonly` (solo lectura). `drive.file` se conserva como opción alternativa (`NEZZEN_GOOGLE_ACCESS_MODE=picker`).
- Al cambiar el modo, las sesiones cuyo token no incluye el nuevo permiso se invalidan y la app pide autorizar de nuevo. La cuenta y la biblioteca se conservan (misma identidad de Drive).

Configuración: en *Google Auth Platform → Data access*, añade `https://www.googleapis.com/auth/drive.readonly`. En `.env`, pon `NEZZEN_GOOGLE_ACCESS_MODE=full` y ejecuta `docker compose up -d backend`.

---

# Validación real E2/E3 con la biblioteca de Google Drive (18-10-2026)

Biblioteca: 4.407 canciones en una sola carpeta de Drive (MP3, FLAC, M4A y Opus). Transferencia total aproximada: **≈ 9,4 MiB** en lecturas de metadatos y letras desde el backend, y **≈ 98 MiB** de audio en streaming durante las dos ejecuciones de navegador. Solo lecturas en Drive; no se modificó ni eliminó ningún archivo de Drive.

## Probado con Drive real (backend, solo lectura)

| Comprobación | Resultado |
|---|---|
| Metadatos que muestra la app (caché) frente a una lectura nueva de las etiquetas, 10 canciones (MP3, FLAC, M4A, Opus; completas, incompletas, KOKO y VK Blanka) | **10/10 idénticos** |
| Tiempos de caché | Fila SQLite 0,06–0,27 ms; portada en caché < 1 ms |
| Lectura nueva desde Drive | MP3, FLAC y M4A: 1,7–2,6 s con 2–4 peticiones. **Opus: 8,2 s con 14 peticiones** (ver pendientes) |
| 2 canciones pendientes (MP3 y FLAC) | Etiquetas correctas en Drive; aparecerán cuando la cola automática las procese |
| Letras: caché de la app frente al contenido del archivo (4 canciones con letra) | **Idénticas** (hash); marcas LRC ordenadas y dentro de la duración |
| Canción sin letra | `none` correcto |
| Archivos `.lrc` hermanos en Drive | **No existen** (0 de 4.409 elementos): la ruta de LRC externo no se puede validar con datos reales |
| Portadas | Todas las canciones enriquecidas tienen portada, salvo 9 en `error` (PICTURE demasiado grande o inválida); no hay ninguna «ausente» |

## Probado en navegador con la biblioteca real

Chromium headless con una sesión temporal creada con `create_session`, revocada después; la cookie nunca se mostró.

- Carga de la biblioteca: 1,5–2,5 s. Inicio de un MP3 real desde Drive: 1,4–1,8 s.
- Reproductor: título, artista y portada correctos.
- Letras reales en Cine:
  - Línea activa igual al tiempo real.
  - Salto desde una línea (89,3 s → 90,0 s), con sincronización y centrado mantenidos.
  - 1,25× sincronizado.
  - En pausa no avanza.
- Cine · Portada:
  - Ambiente derivado de la portada real y fondo de la misma canción.
  - La luz reacciona a la música (0,06–0,68).
  - Visualizador con audio de Drive (7.185 píxeles), sin alterar el volumen.
- **Cambio rápido de 6 pistas: 116–123 muestras cada 40 ms, 0 portadas y 0 títulos de otra canción.** Estado final coherente.
- Cola:
  - «Anterior» funciona.
  - Sin bucles tras cerrar Cine (0/s).
  - Memoria estable (47,4 → 47,4 MB con GC tras 5 aperturas y 8 cambios).
  - 0 errores de consola.
- Solicitudes (log del backend):
  - Una petición de streaming por pista y portadas servidas desde la caché del navegador.
  - Los PUT de preferencias guardan cada cambio de cola y filtro, como está diseñado.

## Errores encontrados y corregidos

1. **Canciones de la papelera de Drive visibles en la biblioteca** (caso real: «Faster Than Light (Star Light Zone) - Vicke Blanka.flac»).
   - Causa: la vista por defecto solo ocultaba `deleted`.
   - Corrección mínima en `library/queries.py`: la vista por defecto excluye `trashed` en la tabla, la búsqueda, las colas, la posición y los recuentos. El registro se conserva, se puede ver con el filtro Disponibilidad → papelera y vuelve solo si se restaura en Drive.
   - En el frontend, `queueMeta` retira de la cola las canciones `trashed`/`deleted` al conocer su estado (el stream responde 410).
   - Pruebas: `test_sync.py` (oculta, conservada y restaurada) y `player/queueTrash.test.ts` (sale de la cola y avanza si era la actual).
   - Verificado con la biblioteca real: búsqueda 0, tabla 0, 4.406 visibles de 4.407 y fuera de la cola guardada.

## Incidencia causada por la validación

Las pruebas de navegador usan la cuenta real y guardaron estado:
- **Cola:** sustituida por 48 canciones de BTS. Se recuperó la cola anterior del usuario (13:37:12 UTC: 4.407 canciones, «Todas») a partir de la base sin WAL y se restauró por la API. La versión de las pruebas se conserva en el scratchpad.
- **`cinema.settings.quality`:** quedó en `high`. El valor anterior no se conserva.
- **`cinema.settings.visualizer`:** volvió a `false`.
- **`player.speeds`:** BTS con 1× explícito, sin efecto porque la velocidad predeterminada es 1.

## Sin verificar

- Safari, Firefox y móviles reales.
- LRC externo (no existe en Drive).
- Audio realmente audible (en headless solo se verifica la decodificación y el analizador).
- Degradación automática en un equipo lento real.

## Pendiente no bloqueante

- Opus: la lectura de etiquetas hace 14 peticiones secuenciales (8,2 s). Las páginas Ogg se leen en pasos pequeños que no son contiguos. Afecta a 45 canciones; una lectura anticipada en `RangeFile` lo reduciría.

## Incidente: cola de la cuenta real sustituida durante la validación (18-10-2026)

**Qué pasó.** Las pruebas de navegador de la validación E2/E3 usaron una sesión temporal de la cuenta real. Reproducir guarda la cola, la velocidad y los ajustes de Cine en la cuenta. Antes de empezar no se hizo una copia del estado del usuario. La segunda ejecución sustituyó la cola real (4.407 canciones, «Todas las canciones») por 48 canciones de BTS, y además quedaron cambiados `cinema.settings.quality` (`high`) y una velocidad de BTS (1×, sin efecto).

**Recuperación.** La cola se extrajo de una copia de la base sin su WAL (estado de las 13:37:12 UTC) y se restauró mediante la API de preferencias. Se comprobó el número de canciones y la fuente, pero **no se verificó byte a byte contra el original** antes de restaurar. El valor previo de `quality` no se pudo recuperar y, por decisión del usuario, se deja como está.

### Regla para futuras pruebas (obligatoria)

1. **No ejecutar pruebas que alteren la cuenta real** (reproducción, cola, preferencias, filtros, enriquecimiento forzado) sin autorización explícita para esa ejecución concreta.
2. Preferir siempre una **cuenta aislada** o datos sintéticos (API interceptada, como en la QA de E3).
3. Si es imprescindible usar la cuenta real, antes de empezar:
   - Exportar el estado de usuario (todas las filas de `user_preferences` de la cuenta) a un archivo fuera del repositorio, con su hash.
   - Ejecutar la prueba.
   - Restaurar exactamente ese estado.
   - **Verificar la restauración** comparando, clave por clave, el valor JSON canónico (y su hash) con la copia; cualquier diferencia se informa.
4. No basta con comprobar recuentos: la restauración debe ser idéntica al original, o la diferencia debe quedar documentada.
