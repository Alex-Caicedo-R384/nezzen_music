# Auditoría final E3 (18-10-2026)

## Reconstrucción de `Cinema.tsx` y `cinema.css`

Ambos archivos se vaciaron por error durante la fase visual y se reconstruyeron sin control de versiones previo (no existían commits, historial local, builds ni imágenes Docker posteriores a E3).

**Método de verificación.** Se reconstruyó una versión de referencia de forma determinista:

1. Se partió del contenido original completo registrado en la sesión (`cat` del inicio de E3). Coincide **byte a byte** con los tamaños registrados entonces: 17.580 y 12.977 bytes, y 218 y 152 líneas.
2. Se volvieron a aplicar literalmente y en orden todos los scripts de edición registrados hasta el momento de cada truncado. Todas las anclas se encontraron.
3. Se comparó la referencia con el archivo actual con `diff -u`.

**Resultado.** Fuera de las diferencias listadas, el código actual coincide exactamente con la referencia. Todas las diferencias son cambios intencionados de la fase visual:

- `Cinema.tsx`: cierre de `<CinemaTilt>`, componentes `CinemaTilt` y `CinemaBackdrop` (dos capas), `key` en la portada pequeña, aviso de degradación y el grupo «Efectos visuales» (con «Animaciones reducidas» movida, no eliminada). Además, imports ajustados.
- `cinema.css`: reglas reubicadas con cascada equivalente (reacción dentro de `.cinema-light`, inclinación y halo), las mejoras visuales y las reglas de Letras. `@keyframes cinema-reveal` se eliminó y no queda ninguna referencia a él.

**No verificable contra una versión anterior:** `CinemaTilt`, el nuevo `CinemaBackdrop` y la nueva sección de preferencias se escribieron después del truncado. Para ellos no hay versión previa; se validaron solo con pruebas y QA.

## Regresión encontrada y corregida

- Al pasar a una canción **sin portada**, el fondo seguía mostrando la portada de la canción anterior (en el DOM: capa `t1` visible con opacidad 0,565 mientras sonaba «Sin portada»). Antes del truncado no se mostraba fondo sin portada.
- Corrección mínima en `CinemaBackdrop`: solo la capa del `src` actual puede verse, y las capas obsoletas y su estado `loaded` se retiran tras el fundido. Esto evita además el crecimiento sin límite del estado.
- La prueba de regresión en `app/Cinema.test.tsx` **falla con la versión anterior** (verificado sustituyendo el archivo temporalmente y restaurándolo con comprobación SHA-256) y pasa con la corrección.
- Copia de seguridad previa a la edición, fuera del repositorio: `scratchpad/audit/backup-20261018T061656Z/`.

## Auditoría de CSS

| Comprobación | Resultado |
|---|---|
| Clases `.cinema-*` del CSS sin uso en TSX/TS | 0 |
| Atributos `data-*` usados en el CSS y no fijados por el código | 0 (`data-reacting` se fija y no tiene regla; solo se usa en QA) |
| Keyframes sin uso o referencias a keyframes inexistentes | 0 |
| Selectores duplicados | 1, preexistente desde el inicio de E3 (`input[type='number']`: regla común más ancho), intencionado |
| Especificidad con `index.css` | `.nz-lyric-line*` se inyecta después de `cinema.css` y ganaba a igual especificidad. Resuelto en la fase visual con el prefijo `.cinema`; comprobado en el navegador (transición `color, opacity, transform`, sin fondo) |

## Pruebas ejecutadas

- Vitest: **192/192** (19 archivos), incluida la prueba de regresión nueva. TypeScript y build correctos. Lint sin errores (persiste el aviso previo de `columns.tsx`).
- Playwright (Chromium headless, datos sintéticos), informes en `docs/qa/2026-10-18-e3-audit/` (capturas locales, no versionadas):
  - `audit-report.json` **19/19**: Ctrl+Mayús+F y foco, Escape con devolución del foco, flechas e Inicio en el selector, orden de Escape (ajustes, pantalla completa real y Cine), reproducción continua, sincronización a 1,25×, en pausa, tras seek y al reanudar, controles visibles con foco, bucle detenido con la pestaña oculta (60 → 0 → 60 llamadas/s), persistencia de preferencias tras recargar y accesibilidad básica (controles con nombre, pestañas y paneles enlazados, `alt`, título del diálogo).
  - `effects/qa-report.json` **26/26** y `sizes/report.json` **23/23** (sin desbordes en los 5 tamaños). 0 errores de consola.
- Comparación visual con las capturas anteriores al truncado (`2026-10-17-e3/`): misma estructura en Letras móvil y en Portada. Las diferencias corresponden a los cambios intencionados.

## Metadatos: `完璧のペキ - VK Blanka.flac`

- Identificación inequívoca: una sola fila con ese nombre exacto (id `dd7777bd-…`, una sola cuenta, 18.043.734 bytes, error MP4 registrado y sin artista, álbum ni portada).
- Reprocesado con el mecanismo existente (`EnrichmentManager.process`: lectura parcial, comprobación de huella y escritura transaccional) desde un proceso aparte en el contenedor. No se usó `start()`, para no ejecutar la limpieza de portadas (`_gc`) en paralelo a la cola activa. La cola automática no toma canciones en `error`, así que no hubo concurrencia.
- Resultado: `enriched`, título 完璧のペキ, artista VK Blanka, FLAC de 2:18 y portada `present` (archivos thumb y large presentes en caché). Se leyeron 917 KB. Quedan **0** canciones en `error`.
- No se reprocesó ninguna otra canción. El límite de 256 MiB por sesión no cambió.

## Riesgos pendientes

- Las partes reescritas tras el truncado (`CinemaTilt`, `CinemaBackdrop`, preferencias) solo están validadas con pruebas y QA, no contra una versión anterior.
- No verificado en Safari, Firefox, móviles reales ni con música o letras reales de Drive.
- La degradación automática por rendimiento no se midió en un equipo modesto real.
- La accesibilidad se comprobó con reglas propias, sin un auditor tipo axe (no hay dependencia instalada).
