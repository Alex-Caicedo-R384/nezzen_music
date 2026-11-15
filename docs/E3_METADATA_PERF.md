# Metadatos: diagnóstico y correcciones (continuación E3)

Investigación con la biblioteca real (4.448 canciones en Google Drive) mediante lecturas Range de solo lectura instrumentadas dentro del contenedor backend. No se escribió en Drive ni en la base durante las mediciones.

## Estado inicial observado (SQLite real)

| Estado | Canciones |
|---|---|
| `enriched` | 2.436 |
| `pending` | 1.965 |
| `needs_authorization` | 5 FLAC (28–34 MiB) |
| `error` | 1 FLAC (`MP4StreamInfoError: not a MP4 file`) |

Ritmo histórico según `enriched_utc`: unas 20–25 canciones por minuto con 3 hilos, es decir, unos 7–9 s por canción.

## Causas medidas

1. **Latencia por petición, no ancho de banda.** Cada petición Range a Drive cuesta 450–1.100 ms. `RangeFile.read()` pedía los bloques de 64 KiB que faltaban uno a uno. Una portada ID3 de 1,5 MiB costaba **24 peticiones seguidas (15,1 s)**.
2. **Portadas FLAC gigantes delante de las etiquetas.** Los 5 FLAC en `needs_authorization` tienen un bloque PICTURE de 8,7–13,8 MiB antes de un VORBIS_COMMENT de unos 5 KiB. Mutagen lee el bloque entero, así que se superaba el presupuesto de 8 MiB tras 128 peticiones (unos 98 s) y la canción se quedaba sin título ni artista.
3. **Empate de formato FLAC/MP4.** `RangeFile.name = "range"` ocultaba la extensión. Un FLAC convertido con ffmpeg lleva `major_brand=mp41` en los comentarios, dentro de los 128 bytes que Mutagen puntúa. Eso producía un empate 1–1 que ganaba MP4.
4. **La canción en reproducción no tenía prioridad.** Solo se priorizaban las filas visibles y el panel de detalles. El reproductor mostraba el nombre de archivo hasta que la cola llegaba a esa canción.
5. Además (no se modificó): el presupuesto automático de 256 MiB por sesión equivale a unas 550 canciones y luego pausa la cola (`budget`) hasta que el usuario la reanuda. Es una protección intencionada de transferencia; ahora se agota igual en bytes, pero en mucho menos tiempo.

## Correcciones

| Causa | Cambio | Archivo |
|---|---|---|
| 1 | Los bloques contiguos que faltan se piden en una sola petición; el presupuesto se comprueba antes de pedirlos | `metadata/range_reader.py` |
| 2 | Lector FLAC disperso: recorre las cabeceras de bloque, lee STREAMINFO, comentarios e imágenes que caben en el presupuesto, y salta PADDING, SEEKTABLE y portadas gigantes sin descargarlas. El bitrate sale del tamaño real | `metadata/reader.py` |
| 2 | Una portada omitida deja `artwork_state='error'` (no «ausente») y **nunca borra una portada válida ya cacheada** | `enrichment/__init__.py` |
| 3 | Detección por contenido (`fLaC`) y nombre real de archivo para Mutagen. También se aplica a las letras incrustadas | `metadata/reader.py`, `lyrics/service.py` |
| 4 | El reproductor prioriza (nivel alto) la canción actual y la siguiente | `components/layout/PlayerBar.tsx` |

## Medición con Drive real después del cambio

Mismo script, mismos archivos y solo lectura:

| Archivo | Antes | Después |
|---|---|---|
| MP3 con portada de 1,5 MiB | 24 peticiones, 15,1 s | 3 peticiones, 2,0 s |
| MP3 normal | 3 peticiones, 1,9 s | 3 peticiones, 1,8 s |
| FLAC «VK Blanka» | error MP4 | 2 peticiones, 1,6 s, etiquetas correctas |
| FLAC con PICTURE de 8,7–13,8 MiB | 128 peticiones, unos 98 s, `needs_authorization` | etiquetas leídas, portada omitida |

La aplicación en marcha (recarga en caliente de Compose) volvió a procesar con el código nuevo **los 5 FLAC** que estaban en `needs_authorization` (00:17:33–00:17:36 UTC del 18-10-2026): ahora están `enriched` con artista y `artwork_state='error'`. Un primer informe hablaba de «4 de 5» por un filtro SQL incompleto; está corregido aquí.

`完璧のペキ - VK Blanka.flac` se reprocesó el 18-10-2026 con el mecanismo existente y quedó `enriched` con etiquetas y portada (detalles en `E3_AUDIT.md`). No quedan canciones en `error`. El límite de 256 MiB por sesión se mantiene sin cambios hasta analizar sus implicaciones.

## Ya cubierto y verificado sin cambios

- Repetir una sincronización no vuelve a leer canciones sin cambios (huella md5, o tamaño y fecha).
- Hay protección contra lecturas simultáneas de la misma canción (`_inflight`).
- La escritura comprueba que la huella no cambió durante la lectura.
- El frontend parchea solo las filas actualizadas mediante el cursor `updated_ids`, sin recargar la tabla, y refresca el reproductor desde la misma caché.

## Pruebas

- Backend: **308 aprobadas** (antes 300). Nuevas:
  - Una sola petición para bloques contiguos.
  - FLAC con PICTURE mayor que el presupuesto.
  - FLAC con portada pequeña.
  - Empate FLAC/MP4, reproduciendo el fallo anterior.
  - MP3 sin etiquetas.
  - FLAC truncado.
  - Enriquecimiento de un FLAC con portada gigante sin autorización.
  - Una portada omitida no borra la cacheada.
- Frontend: prueba de que la canción actual y la siguiente se envían a `/prioritize`.

## Limitaciones

- Los FLAC con portadas de más de 8 MiB no muestran portada (por diseño, para no descargar 9–14 MiB por canción). Se puede obtener con la descarga completa autorizada.
- No se midió el tiempo total de la cola completa tras el cambio. Las cifras son por archivo.
