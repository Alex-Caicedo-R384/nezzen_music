# E5: biblioteca musical (implementada)

Decisiones del usuario (vistas reales de Álbumes, Artistas y Géneros, «Sin álbum» solo para canciones sin álbum, modo «Seleccionar» en móvil, mosaico en la cabecera y filtros sin el tope de 500). Se trabajó solo con datos sintéticos, sin dependencias nuevas y sin commits.

## Backend

| Elemento | Detalle |
|---|---|
| `GET /api/library/albums`, `/artists`, `/genres` | Agrupación paginada en SQLite (`GROUP BY`), con búsqueda (`q`), orden (`name`, `artist`, `tracks`, `year`, `recent`) y la portada de una pista real (`max(hash‖'\|'‖id)` en una sola pasada). Los artistas devuelven hasta 4 portadas distintas (una consulta con ventanas). Se respeta la vista por defecto: la papelera queda fuera |
| Identidad de álbum | Par **exacto** (álbum, artista del álbum y, si falta, el de la pista), sin plegar mayúsculas ni acentos. Dos «Greatest Hits» de artistas distintos son álbumes distintos; un álbum de una sola canción es una entidad propia. **«Sin álbum»** es un único grupo, al final, solo con las canciones sin álbum |
| Artistas y géneros | Valor exacto; «Artista desconocido» y «Sin género» al final. No se separan ni fusionan artistas («A, B» es un artista tal como está etiquetado) |
| `album_key`, `album_artist_key`, `artist_key`, `genre_key` | Filtros exactos nuevos en `/tracks`, `/tracks/ids` y `/position`: abrir y reproducir un grupo usa exactamente sus canciones. `''` significa «sin valor» y el frontend **sí lo envía** |
| `GET /api/library/values` | Valores de artista, álbum y género con búsqueda y paginación: **sustituye al tope fijo de 500** |
| Rendimiento (50.000 canciones sintéticas) | álbumes 141 ms · artistas 90 ms · géneros 75 ms · valores 36 ms |

## Frontend

- **Cabecera contextual** (`LibraryView`):
  - Título según el contexto: todas, búsqueda («Resultados para…») o álbum, artista o género abierto, con «volver» y «Reproducir».
  - Estadísticas y píldoras de estado (sincronización, metadatos pendientes).
  - **Mosaico** con las portadas de las filas ya cargadas: sin portadas no hay mosaico (solo velo); con pocas, se repiten. Un velo por tema garantiza la legibilidad, también con portadas blancas. Se desactiva en alto contraste e intensidad Desactivada.
  - **Compactación sin saltos:** `IntersectionObserver` (sin *listener* de scroll) y pliegue continuo con `grid-template-rows`; el `scrollTop` de la tabla no cambia.
- **Tabla** (`TrackTable`), con la virtualización, la paginación, el orden y la selección de antes:
  - La cabecera sticky es opaca, sin `backdrop-blur`: una capa de desenfoque menos.
  - Filas con hover de cristal, selección con borde de acento y la canción actual con un degradado estático del color de la portada.
  - ▶ sobre la portada (un clic reproduce como el doble clic) y acciones rápidas en hover («A continuación» y «⋯»).
  - «⋯» y el clic derecho comparten **un único** `RowMenuItems`.
  - Acciones masivas (Reproducir, A continuación, Al final) con la misma lógica de cola.
  - Esqueletos con la forma real de la fila y un brillo suave.
  - **Columnas responsive:** las de menor prioridad se ocultan solo en pantalla, sin tocar las preferencias guardadas.
  - **Lista de dos líneas** cuando el **contenedor** mide < 700 px (móvil y tableta con el lateral abierto), con el mismo virtualizador (filas de 64 px), «⋯» y el modo **«Seleccionar»** (casillas y barra masiva; el uso normal no cambia; no hay pulsación prolongada).
- **Filtros** (`FilterBar`):
  - Artista, álbum y género con búsqueda y paginación en el servidor («Cargar más», «x de N»).
  - Chips con material E4.
  - Por debajo de 1024 px: «Filtros (n)» en un cajón y chips activos eliminables.
- **Álbumes, Artistas y Géneros** (`GroupView`): rejilla **virtualizada en 2D** (columnas según el ancho real, unas 24 tarjetas montadas con 1.584 álbumes), páginas de 60 desde el servidor, búsqueda y orden. Las tarjetas tienen portada, mosaico de 4 (artistas) o monograma; la elevación en hover usa solo `transform`. Hay ▶ para reproducir el grupo y se abren con Enter o espacio.
- **Lateral:** las vistas nuevas están disponibles, el activo tiene reflejo y las colecciones aparecen como «Próximamente».
- **Estados** (`LibraryState`): carga, vacío, sincronizando, sin resultados y error con «Reintentar», con un orbe con halo, compartidos por la tabla y las rejillas.

## Pruebas

- **pytest 317/317** (nuevo `tests/test_library_groups.py`, 9 pruebas):
  - Identidad sin fusiones superficiales.
  - Apertura exacta y «Sin álbum».
  - Portadas reales.
  - Artistas (4 portadas) y géneros.
  - Paginación, búsqueda y orden.
  - Valores > 500.
  - Aislamiento entre cuentas.
  - 50.000 canciones.
- **Vitest 213/213** (nuevo `app/E5Library.test.tsx`, 11 pruebas):
  - Agrupación en el servidor, apertura exacta y volver.
  - «Sin álbum» con la clave vacía.
  - ▶ de grupo.
  - Géneros.
  - Filtro de 620 artistas.
  - Móvil con selección y acciones masivas.
  - Tableta en tres franjas sin tocar las preferencias.
  - Mosaico sin portadas o con pocas.
  - Lateral.
- TypeScript y build correctos. Lint sin errores (dos avisos informativos: el previo de `columns.tsx` y `react-virtual` en `GroupView`; el proyecto no usa React Compiler).
- **Playwright con 10.000 canciones** (`qa/e5-report.json`) **55/55**:
  - **Rendimiento:** como máximo 37 filas en el DOM durante un scroll de punta a punta; 2 tareas largas; 41 MB de heap.
  - **Cabecera:** compactación sin salto.
  - **Tabla:** orden por título; selección con Mayús; doble clic; búsqueda global con localización.
  - **Agrupaciones:** 24 «Greatest Hits» distintos y «Sin álbum» al final.
  - **Navegación:** teclado en las tarjetas; volver; ▶ de artista.
  - **Filtros:** artista en la posición 851 de 891 encontrado y aplicado.
  - **Responsive:** móvil (lista, «⋯», Seleccionar, cajón y objetivos táctiles) y tableta (sin desborde ni cambios de preferencias).
  - **Contraste WCAG** medido en tres temas: título sobre el mosaico, filas normal, actual y seleccionada, chips y tarjetas.
  - **Estados y movimiento:** movimiento reducido sin animaciones; error y sin resultados.
- **Caché real** (`cache-probe.mjs`, servidor HTTP sin `page.route`): cada URL del mosaico llegó al servidor **una sola vez** (la de la tabla).
- **Capturas:** `before/` y `after/` (78 + 78; 5 tamaños × 3 temas) y 14 comparativas en `compare/`. Desenfoque visible en canciones: 2 → 1.

## Problemas encontrados durante la QA

- La rejilla de escritorio en tableta (contenedor de unos 600 px) desbordaba 244 px incluso ocultando columnas → lista de dos líneas por ancho de contenedor.
- `trackSearchParams` descartaba `''`: «Sin álbum» habría listado toda la biblioteca → las claves exactas se envían siempre.
- Las reglas `.nz-row` de `index.css` (que se inyecta después) habrían anulado los estilos nuevos → una sola fuente en `library.css`.
- Errores del propio arnés corregidos sin tocar la app: colisión de IDs sintéticos con las claves de los esqueletos, medición de contraste que incluía el ecualizador o el borde de la píldora, y caché HTTP desactivada por `page.route`.

## Limitaciones

- Las búsquedas de grupos y valores usan `LIKE` de SQLite: insensibles a mayúsculas solo en ASCII y sin plegar acentos («album» no encuentra «álbum»). La búsqueda de canciones sí normaliza.
- No se crea una categoría «Sencillos»: no hay un dato fiable para identificarlos.
- La identidad exacta implica que variantes de escritura («ARIRANG» y «Arirang», «Ana» y «Ana ») son grupos distintos. Es intencionado; la limpieza de etiquetas queda fuera de alcance.
- No hay pulsación prolongada para seleccionar en móvil (se usa el botón «Seleccionar»).
- En Géneros el espaciado vertical entre tarjetas es generoso; es una decisión estética revisable.
- No verificado en Safari, Firefox, dispositivos reales ni con la biblioteca real (por la regla de no alterar la cuenta).
