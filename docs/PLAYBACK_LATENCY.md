# Latencia al cambiar de canción

Fecha: 19-10-2026. Sin dependencias nuevas, un solo `<audio>`, sin crossfade ni reproducción simultánea. Sin commits.

## Causa medida (Drive real, solo lectura, sin tocar cola ni preferencias)

Tiempo hasta el primer byte de `files.get?alt=media` con Range, por el mismo cliente HTTP con keep-alive que usa la app. Sin redirecciones; el token estaba en caché (0 ms).

| Formato | Primer byte (mediana) | n |
|---|---|---|
| MP3 | 753 ms | 6 |
| M4A | 785 ms (un pico de 2 s) | 6 |
| Opus | 772 ms | 6 |
| FLAC | 1408 ms (1 MB en 1640 ms) | 16 |

**Conclusión:** en un cambio sin precarga, la mayor parte de la espera es la latencia de Google Drive (0,75–1,4 s). Lo demás es pequeño:

- **Aplicación:** del clic al `play` del elemento pasan unos 0,13 s.
- **Navegador:** preparar el audio (de `loadstart` a `playing`) le lleva unos 0,2 s.

## Cambios

- **Precarga del inicio de la canción:** el backend guarda en memoria el primer MB de cada canción precargada (como máximo 16) y se sirve con un 206 válido. El navegador sí reutiliza esos bytes: la primera petición `bytes=0-` de cada cambio se atiende desde la caché; está comprobado en los registros reales del backend.
  - **Qué canciones se precargan:** las 2 siguientes, la anterior, la fila sobre la que pasa el ratón o en la que se hace clic, y el resultado resaltado en la búsqueda.
  - **Coste:** solo lecturas parciales (1 MB por canción), sin repetir.
- **Unir lecturas en curso:** si se pide reproducir una canción mientras su precarga sigue en curso, se espera a esa lectura en lugar de abrir otra a Drive. Antes se hacían dos lecturas sin ninguna ganancia.
- **Arranque audible:** la nueva canción arranca al 70 % de volumen y llega al 100 % en 90 ms. Se eliminó el fundido de salida al cambiar, que añadía 0,2 s de silencio.
- **Aviso de carga discreto:** el indicador «cargando» solo aparece si la espera supera 0,8 s.

## Medición controlada

Chromium, API simulada y Drive simulado con 750 ms hasta el primer byte. El tiempo va desde la acción hasta que el audio avanza; incluye ~50 ms del propio criterio de medida y la latencia de Playwright al hacer clic.

| Escenario | Sin unir lecturas | Con unir lecturas |
|---|---|---|
| Doble clic sin precarga (frío) | 1169 ms | 1084 ms |
| Siguiente (precargada) | 393 ms | 352 ms |
| Anterior (precargada) | 331 ms | 396 ms |
| Hover de 300 ms y doble clic (precarga en curso) | 688 ms | 749 ms |
| 3 × Siguiente rápido (hasta que suena la última) | 701 ms | 661 ms |
| Lecturas a Drive en la sesión | 3 | **1** (2 unidas) |

Lectura de los datos:

- **Con la canción precargada,** el cambio queda en ~0,3–0,4 s, frente a ~1,1 s en frío.
- **Unir lecturas no acelera el caso «en curso»:** se espera lo que le falta a la lectura que ya está en marcha. Sí evita duplicar la transferencia: de 3 lecturas a Drive se pasa a 1.
- **Cambios rápidos:** solo suena la última canción elegida.

## Pendiente o hipótesis (requiere Drive real)

- **Canciones no precargadas:** saltar a una canción cualquiera (sin hover, ni siguiente, ni anterior) sigue esperando a Drive, unos 0,75 s, o ~1,4 s en FLAC.
- **Seek a una zona no cargada:** también espera a Drive.
- **Bajar de ~0,3 s:** exigiría un segundo elemento de audio ya preparado, o MediaSource, y eso cambia la arquitectura. Queda pendiente de tu aprobación.
- **Reproducción sin cortes (gapless) y crossfade:** no están implementados ni prometidos.
- **Medida pendiente:** el silencio real entre canciones con Drive real y con red lenta no está medido de extremo a extremo.
