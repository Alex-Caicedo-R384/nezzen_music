# E4: evolución visual premium (implementada)

Decisiones del usuario: controles completos en el expandido, fundido de portadas en Cine y el lenguaje visual extendido a toda la app. Ninguna capa nueva de `backdrop-filter`; datos sintéticos únicamente; sin commits.

## Sistema de diseño (`styles/index.css`)

| Elemento | Qué es |
|---|---|
| Materiales | `nz-chrome` (barra superior y lateral: discretos, sin sombra) < `nz-glass` (contenido y detalles) < `nz-float` (reproductor: única superficie base con desenfoque) < `nz-glass-strong` (menús, diálogos, paleta, cajones) |
| Tokens por tema (oscuro, claro y contraste) | `--surface-chrome`, `--surface-content`, `--surface-float`, `--rim-light`, `--rim-edge`, `--rim-glow`, `--elev-content/float/overlay`, `--chip`, `--chip-strong`, `--glow-k` |
| Componentes (`@layer components`, para que las utilidades de Tailwind sigan ganando) | `.nz-rim` (borde de luz degradado, estático), `.nz-ctl` y `.nz-ctl-primary` (controles únicos para la barra, el expandido y Cine), `.nz-dock`, `.nz-art-frame`, `.nz-segmented` y `.nz-segment-active` |
| Movimiento | Se reutilizan `--motion-*` y `--ease-out`, compartidos por todas las superficies |
| Eliminado | `--glass-edge`, `--glass-highlight` y `--shadow` (sin usos) y `.nz-play-btn` (sustituido) |

## Cambios por zona

- **Reproductor normal:**
  - Cristal flotante con reflejo superior y línea de luz del color de la canción.
  - Sombra teñida y portada con borde de luz.
  - Controles `.nz-ctl` con hover de cristal, pulsación a 0,92 y anillo de foco.
  - Progreso con brillo estático, relieve interior y halo en el tirador.
  - Texto secundario a `--fg-muted` (contraste medido de 3,9:1 a 6,2–8,1:1).
- **Reproductor expandido:** composición propia sobre el mismo `Dialog` de Radix.
  - Fondo: la portada cacheada con `filter` estático y un velo.
  - Portada protagonista con halo-reflejo.
  - Dock con aleatorio, anterior, reproducir, siguiente y repetir.
  - Volumen, velocidad y Cine con los mismos componentes y el mismo store que la barra.
  - Letras en una tarjeta de cristal, sin título duplicado y con herramientas en «Letra y desfase».
  - Responsive: hoja a pantalla completa en móvil (secundarios en «Más controles», un desplegable accesible), una columna por debajo de 1024 px y dos columnas desde 1024 px.
  - Restaura el foco al cerrar, cosa que antes quedaba en `BODY`.
- **Cine:**
  - Dock flotante tintado con la portada; el selector de vistas usa el mismo material.
  - Viñeta, haz de luz y un velo de legibilidad que solo actúa con portadas claras (luminancia medida, `--cover-l`).
  - Fundido cruzado de portadas de 420 ms, con 2 capas como máximo y descarte inmediato en cambios rápidos. Sin portada, la anterior se funde. Con movimiento reducido el cambio es inmediato.
  - Visualizador como «suelo» de luz del color de la portada, con máscara e intensidad según Sutil/Inmersiva; el color se relee una vez por segundo.
- **Resto de la app:**
  - Barra superior y lateral en `nz-chrome`.
  - Menús, diálogos, cajones y paleta con borde de luz.
  - Elementos de menú con reflejo al resaltarse.
  - Controles segmentados (Apariencia y modo de cola) con pista hundida y opción activa con brillo.

## Rendimiento

- **Capas con `backdrop-filter` visibles** (todas las combinaciones de tamaño y tema):

  | Vista | Antes | Después |
  |---|---|---|
  | App | 4–6 | 2 |
  | Expandido | 6–8 | 2 (el panel aporta 0) |
  | Cine | 4–6 | 0 |
  | Ajustes | 8 | 4 |

- **Motivo:** las superficies base desenfocaban solo el degradado ambiental, que ya es suave, así que se eliminó su `backdrop-filter` sin cambio visible. Con Cine abierto, la interfaz de debajo deja de pintarse (`data-covered`, con `visibility: hidden`); el `<audio>` no se ve afectado.
- **Cine en calidad Alta:** un solo bucle (60 rAF/s y 0 al cerrar), unos 4 layouts/s, unos 13 ms/s de script y 30 MB de heap. Sin bucles nuevos.

## Correcciones encontradas en la QA (todas con prueba o comprobación)

1. Contraste insuficiente del artista y el tiempo en la barra (3,87–4,49:1) → `--fg-muted`.
2. El expandido no devolvía el foco al cerrar con Escape (Radix sin `Trigger`; el problema ya existía) → foco recordado al abrir.
3. Las animaciones infinitas seguían repitiéndose con movimiento reducido (ecualizador de la fila activa; ya existía) → `animation-iteration-count: 1` en la regla global.
4. En tema claro, el icono de reproducir era invisible en el expandido (`--bg` claro dentro de un panel oscuro) → `--bg` fijado en el panel; contraste del icono de 16–21:1 en los tres temas.

## Pruebas

- Vitest **202/202** (nuevo `app/E4Visual.test.tsx`, 8 pruebas):
  - El expandido comparte el estado (aleatorio, repetición, volumen, velocidad).
  - «Más controles».
  - Foco al cerrar.
  - Fundido: como máximo 2 capas en cambios rápidos, cambio a una canción sin portada y movimiento reducido.
  - `data-covered`.
  - Luminancia de la portada.
- TypeScript y build correctos; lint sin avisos nuevos.
- Playwright `qa/e4-report.json` **50/50**:
  - Contraste WCAG medido sobre píxeles reales en 3 temas, con portada clara y oscura.
  - Teclado y foco visible en la barra, el expandido y Cine.
  - Hover y pulsación.
  - Presupuesto de desenfoque, rendimiento y fundido en el navegador.
  - Movimiento reducido.
  - Volumen, velocidad, aleatorio, seek y letra sincronizada.
  - Hoja móvil.
- Capturas: 75 «antes» y 75 «después» (`before/`, `after/`: 5 tamaños × 3 temas) y 13 comparativas lado a lado (`compare/`).
- Backend sin cambios en E4: no se volvió a ejecutar pytest; la última ejecución dio 308/308.

## Limitaciones y decisiones a revisar

- El expandido es siempre oscuro, también en tema claro. **Confirmado por el usuario (18-10-2026): se mantiene así.**
- En la vista principal de la biblioteca el cambio es deliberadamente contenido (jerarquía, bordes y controles); el salto visual mayor está en el reproductor, el expandido y Cine.
- No verificado en Safari ni Firefox (`mask-composite`, `color-mix` y `oklch` requieren versiones recientes), ni en dispositivos reales o equipos lentos. Todo se probó en Chromium headless con datos sintéticos.
- El contraste de iconos se midió solo en el botón principal; el resto de iconos usa los mismos tokens de texto ya medidos.
