# Sistema visual: tokens Tailwind y política de movimiento (implementación)

Fecha: 18-10-2026. Implementa la auditoría visual previa (retirada del repo; está en el historial) siguiendo su orden: primero base (§9.1, hallazgos P1/P2 de §3) y después las siete zonas de §7. Sin dependencias nuevas (Tailwind 4.3.3 y Motion 14.3.0 ya instalados), sin cambios de backend, OAuth, Drive, cola, audio ni preferencias. QA solo con datos sintéticos. Sin commits.

## 1. Base

### Política de movimiento (`lib/motion.ts`, `components/motion/`)

| Pieza | Función |
|---|---|
| `DURATION`, `EASE`, `SPRING` | feedback 140 ms · menú 190 · vista 240 · panel 340 · canción 380 · Cine 420; spring 380/36/1 sin rebote. Reflejan los tokens `--motion-*` del CSS; `Motion.test.tsx` comprueba que coinciden |
| `resolveMotionPolicy` | `instant` = sistema reducido **o** cuenta reducida **o** intensidad «Desactivada» (ninguna preferencia anula al sistema). `lite` = calidad baja o equipo modesto en Automática: solo fundidos, sin layout compartido. Recorrido 6 px (sutil) / 10 px (inmersiva) |
| `presence`, `indicator`, `iconSwap` | Recetas comunes de entrada/salida, indicador compartido y cambio de icono. Con `instant`: duración 0, también en la opacidad |
| `UiMotionProvider` | Montado en el shell de la cuenta. `MotionConfig` + contexto. **Único escritor** de `data-effects` (antes `useEffectsAttribute`, eliminado) y de `data-motion=lite`. No se suscribe al reloj ni al espectro |
| `useMotionPolicy` | Fuera del shell solo cuenta `prefers-reduced-motion` |

`prefers-reduced-motion` se lee con un `matchMedia` reactivo (`useEffectsEnvironment`). `useReducedMotion` de Motion no se usa porque no se vuelve a renderizar al cambiar la preferencia con la app abierta. El cambio en caliente está comprobado en Vitest y en Chromium.

Regla CSS nueva `[data-effects='off'] *`: con movimiento reducido de la cuenta o intensidad «Desactivada», las animaciones y transiciones CSS de toda la app pasan a ser instantáneas, igual que con la media query del sistema. Antes solo afectaba a portada y texto.

### Tokens (`styles/index.css`)

- **Utilidades Tailwind nuevas** (en `@theme inline`, sin alias que se referencien a sí mismos):
  - `bg-chrome`, `bg-content`, `bg-float`, `bg-overlay`, `bg-chip`, `bg-chip-strong` y `border-rim`.
  - `shadow-content/float/overlay`.
  - `rounded-panel/card/menu`, con una sola fuente: `--radius-panel` se declaró una única vez.
  - `text-caption/label/body/title`, con su interlineado.
- **Variables CSS:**
  - `--motion-feedback/menu/view/panel/cinema`.
  - `--ease-in-out/in`.
  - `--z-content/sticky/overlay/popover`.
  - `--blur-overlay` y `--scrim-a`.
- **Migración solo en los componentes intervenidos:**
  - `rounded-[var(--radius-panel)]` pasa a `rounded-panel` en el shell.
  - `text-[11px]`/`[12px]`/`[15px]` pasan a la escala en controles, menús, diálogos, cajones y barra.
- **Se mantienen sin cambios:** los temas oscuro, claro y contraste, los acentos, el fondo ambiental y los materiales E4.

### Correcciones P1/P2

| Hallazgo | Cambio |
|---|---|
| `EmptyState` animaba `y` sin consultar movimiento reducido | Usa `presence(policy)` |
| `data-effects=off` no cubría controles ni paneles | Regla global + escritor único + `MotionConfig` |
| `Switch` interpolaba `left` | `translate-x` |
| Cabecera de biblioteca interpolaba `grid-template-rows` 380 ms (el contenedor virtualizado se remedía cada fotograma) | Se desvanece con opacity/transform y la altura cambia **una vez** (transición de 0 s con retardo de 190 ms). Expandir: altura inmediata y contenido después |
| Overlay de diálogos usaba `animate-[fade…]` con un keyframe inexistente | Velo animado con Motion |
| Entradas dispares (CSS en drawer/expandido) | Una sola fuente por propiedad: se retiraron `nz-drawer-up/left`, `nz-expanded-in/up`, la animación del scrim y las clases `.nz-art-in`/`.nz-text-in-late` |

## 2. Siete zonas (orden de la auditoría)

| # | Zona | Implementado |
|---|---|---|
| 1 | Vistas y navegación (`App`, `Sidebar`) | `ViewTransition`, con entrada de 240 ms y 6 px, solo de entrada y con clave por vista: no duplica árboles ni remonta por datos, páginas o ámbito. El indicador activo del lateral es compartido (`layoutId`, con spring) |
| 2 | Expandido | `AnimatePresence` + `forceMount` de Radix. En móvil es una hoja que sube 24 px; en escritorio y tableta, una escala de 0,985. La salida dura el 60 % y no recibe eventos. El `AudioEngine` sigue fuera del árbol animado |
| 3 | Portada y metadatos (barra y expandido) | `CoverSwap`: fundido cruzado por `entry.uid` con dos capas como máximo. La capa saliente es `aria-hidden` e `inert`, y se descarta al instante en cambios rápidos. Con movimiento reducido no hay capa saliente. `TextSwap`: título y artista con solo entrada, escalonados 60 ms |
| 4 | Diálogos, cajones y menús | `EnterSurface`/`EnterScrim` con `asChild`, solo de entrada: el cierre, Escape, el foco y el bloqueo de scroll de Radix son inmediatos. Menús con escala de 0,97 desde `--radix-*-transform-origin`. Cajón: sube en móvil y entra por la derecha en tableta |
| 5 | Paleta, filtros, controles y panel derecho | Paleta: entra desde arriba. Chips de filtros activos: `AnimatePresence` + `layout` (grupo acotado a 7 o menos; sin `layout` en calidad baja). Indicadores compartidos en `Segmented` (un `layoutId` por instancia) y en las pestañas Detalles/Cola/Letras |
| 6 | Controles del reproductor | `IconSwap` para reproducir/pausa/cargando, repetición y volumen, en un wrapper interior `aria-hidden`: el botón, su foco, su etiqueta y su área no se transforman. Punto indicador bajo los conmutadores con `aria-pressed` (aleatorio, repetición, letras, cola, silencio), para que el estado no dependa solo del color. Pulsación: se mantiene la escala CSS existente (un solo dueño) |
| 7 | Cine | Indicador compartido de Portada/Letras. Al cambiar de vista, la que aparece entra con un fundido; ambas siguen montadas, así que se conservan el editor y el estado de las letras. Los controles se retiran 8 px hacia su borde. «Personalizar» entra lateralmente |

Cine ya tenía E3 implementado: fundido de portada a dos capas, reacción al audio real, visualizador opcional con `AnalyserNode`, letras sincronizadas con línea actual y desplazamiento automático, y la política `resolveEffects`. No se reconstruyó. Sus animaciones siguen en CSS, gobernadas por `data-transitions`/`data-reduced-motion`. En `CinemaArtStack` y en las letras no se añadió Motion ni `layout`.

**Sin animaciones por fila:** la tabla, las rejillas y la cola virtualizadas no tienen componentes Motion. El DOM de la tabla se mantiene en 37 filas como máximo con 10.000 canciones. Sin cambios en localizar desde la búsqueda global ni en el anclaje de scroll.

## 3. Pruebas

| Comprobación | Resultado |
|---|---|
| Vitest (suite completa) | **228/228** (23 archivos; antes 213). Nuevo `app/Motion.test.tsx`, 15 pruebas: política, contrato TS↔CSS, movimiento reducido en caliente, reducido de cuenta sin PUT, ≤2 capas y el mismo `<audio>` en cambios rápidos, reducido sin capa saliente, icono↔estado real y foco, expandido abrir/Escape/foco con cola, posición, velocidad, volumen y `load()` intactos, abrir y cerrar rápido sin duplicados, menú de velocidad, menú contextual, navegación con un indicador y una vista, pestañas y `Segmented` |
| TypeScript | Correcto |
| Lint | 2 advertencias, las mismas de antes |
| Build de producción | Correcto (sigue el aviso de chunk > 500 kB) |
| pytest (backend sin cambios) | **317/317** en el contenedor de Compose |
| QA Chromium | Ver §5 |

Las dos advertencias de lint no se corrigieron por no ser seguras ni útiles:

- `columns.tsx`: el módulo exporta definiciones de columnas con JSX; separarlo solo afecta al *fast refresh*.
- `GroupView.tsx`: TanStack Virtual es incompatible con React Compiler, que el proyecto no usa.

La advertencia nueva que había introducido (`UiMotionProvider` exportaba un hook) se corrigió moviendo el hook a `useMotionPolicy.ts`.

## 4. Bundle y rendimiento

| Build (`npm run build`) | JS gzip | CSS gzip |
|---|---|---|
| Referencia (auditoría) | 262,71 kB | 18,75 kB |
| Ahora | **266,59 kB (+3,88 kB, +1,5 %)** | 19,10 kB (+0,35) |

El aumento se debe a la proyección de layout de Motion (`layoutId`/`layout`) y a `AnimatePresence`, que antes no se importaban. No se usó `LazyMotion`, porque `layoutId` requiere `domMax` y el ahorro sería pequeño. No se subió el límite de aviso.

**Rendimiento, mismo método antes y después:**

- **Método:**
  - Builds de producción de ambas versiones servidos con `vite preview`.
  - Fixture de 10.000 canciones.
  - Mediana de 4 ejecuciones por versión, en Chromium headless, sobre una máquina WSL2.
- **Tiempo de interacción:** es el tiempo de pared desde la orden de Playwright hasta que el resultado es visible, así que incluye la latencia de la herramienta.

| Medida | 1440×900 antes → después | 390×844 con CPU ×4 antes → después |
|---|---|---|
| Frame p50 / p95 en scroll continuo | 35/55 → **33/45 ms** | 76/105 → 77/110 ms (+5 % p95) |
| Tareas largas en la sesión / máxima | 14/91 → **8/78 ms** | 264/282 → 277/362 ms |
| Filas en el DOM (máx.) | 37 → 37 | 33 → 33 |
| Cambio de canción (mediana) | 324 → 362 ms (+12 %) | 924 → 1004 ms (+9 %) |
| Abrir expandido | 376 → 436 ms (+16 %) | 1074 → 1216 ms (+13 %) |
| Abrir buscador | 119 → 124 ms | 148 → 198 ms |
| Abrir Cine | 252 → 276 ms | 424 → 431 ms |
| Heap JS | 40 → 32 MB | 42 → 38 MB |

- **Scroll y frames:** sin regresión mayor del 10 % en p95, que es el objetivo de la auditoría.
- **Interacciones:** **cuestan algo más.** Los componentes Motion montan más JS que un elemento simple.
- **Corregido durante la medición:** `IconSwap` usaba `mode="popLayout"`, que forzaba una medición de layout síncrona en cada cambio de icono (dos por canción). Ahora apila los iconos en la misma celda de la rejilla y no mide nada.
- **Pendiente:** no se observaron tareas largas nuevas atribuibles a las animaciones, pero no se perfiló cada una por separado.
- **Propiedades animadas:** en Chromium solo se animan `opacity` y `transform`, además de las propiedades personalizadas de color ambiental ya existentes (`--ambient-*`).

## 5. QA visual

Capturas en `docs/qa/2026-10-18-visual/after/{dark,light,contrast}/` (capturas locales, no versionadas):

- **Vistas:** canciones, álbumes, expandido, Cine, Cine-letras, panel derecho conmutado y menú de velocidad.
- **Tamaños:** 1920×1080, 1440×900, 1024×768, 768×1024 y 390×844.
- **Movimiento reducido:** captura en `after/reduced/`.

Las capturas «antes» equivalentes son las de E5 (`docs/qa/2026-10-18-e5/after/` (capturas locales, no versionadas)), tomadas con el mismo fixture y sin este trabajo. Guiones en `docs/qa/2026-10-18-visual/harness/`; resultados en `after/vis-report.json`, `after/vis-report-reduced.json` y `perf-before-after.json`.

| Comprobación (Chromium, todas las rutas `/api/**` simuladas) | Resultado |
|---|---|
| Sin desborde horizontal: canciones, álbumes y expandido × 5 tamaños × 3 temas | 45/45 |
| Movimiento reducido del sistema activado y desactivado **en caliente**, reducido de la cuenta y sin capa de portada saliente | 7/7 |
| Solo transform/opacity animados; DOM de la tabla ≤ 37 filas; como máximo 1 capa de portada saliente | 6/6 |
| Errores de consola | 0 |

La primera ejecución dio 57/58. El fallo era un artefacto de la medición: con movimiento reducido se contaba como animación de `transform` un `nz-fade-in` CSS ya neutralizado (0,01 ms). La comprobación ahora ignora duraciones menores de 1 ms y pasa.

**Defectos visibles corregidos durante la QA** (ya existían antes de este trabajo):

- **Pestañas del panel derecho:** «Cola 9999» se partía en dos líneas. Ahora se mantiene en una (32 px en los 3 temas y a 1920, 1440 y 1024 px).
- **Etiqueta de la cola:** «Después · Todas las canciones» ocupaba dos líneas en una fila virtualizada de altura fija y se montaba sobre la primera canción. Ahora se recorta, con `title`.

**Observaciones sin cambiar (decisión de diseño):**

- En móvil, la barra de progreso del reproductor compacto es corta.
- Los títulos de la cola se recortan mucho a 300 px de ancho.

## 6. Pendiente (no realizado)

- **Portada compartida barra → expandido (`layoutId` entre portal y barra):** no se implementó. El expandido usa entrada propia y fundido de portada.
- **`whileTap` con spring de retorno:** se mantiene la escala CSS existente.
- **Medición por componente:** las latencias de interacción suben un 9–16 % (§4). Falta una medición fina por componente y evaluar `LazyMotion` o retirar Motion de los puntos con menos valor.
- **Fluidez de las transiciones a 60 FPS:** no está garantizada ni medida en un dispositivo modesto real. Tampoco se ha comprobado en Safari, Firefox ni en dispositivos táctiles reales.
- **Calidad «baja» en la UI:** se probó en pruebas unitarias, no en el navegador.
- **Retirada de Cine:** sigue en CSS. Migrarla a Motion no aporta ventaja medida.
