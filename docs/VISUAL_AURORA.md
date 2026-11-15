# Obsidian Glass + Aurora Ambient y Cine Atmosphere (Immersive)

Fecha: 18-10-2026. Se construye sobre [VISUAL_SYSTEM.md](VISUAL_SYSTEM.md): misma política de movimiento, mismos tokens, misma regla de no animar filas. No cambia la reproducción, la cola, las letras, las preferencias, el backend ni Drive. Sin dependencias nuevas y sin commits.

## Sistema visual (Tailwind v4)

- **Tokens oscuros «Obsidian»:**
  - Negro más profundo: `--bg` 0,115, `--bg-deep` 0,075.
  - Superficies de vidrio ahumado más opacas: contenido +0,04, flotante +0,06.
  - Los temas claro y contraste no cambian.
- **Fondo general «Aurora»:** una tercera cinta elíptica superior, con un tono derivado de la portada (−35°). Es estática: solo el tono se interpola, con el `@property` existente.
- **Utilidades nuevas con `@utility`** (combinables con variantes de Tailwind):

  | Utilidad | Qué hace |
  |---|---|
  | `aurora-halo` | Halo de dos tonos, en un solo pseudo-elemento, detrás de un panel |
  | `aurora-edge` | Línea de luz superior teñida |
  | `glass-obsidian` | Tarjeta de vidrio ahumado |
  | `glow-playing` | Halo del color de la canción en el botón principal |

  En contraste y con ambiente «Desactivado» se omiten.

## Modo normal

- **Barra superior:** `aurora-edge`.
- **Lateral:** el elemento activo pasa a un degradado de acento (`bg-linear-to-r`).
- **Panel derecho y cabecera de Álbumes, Artistas y Géneros:** `aurora-halo`.
- **Tabla:**
  - La fila seleccionada tiene un degradado de acento que se desvanece, una barra luminosa y un filo de luz.
  - Títulos en peso medio con un leve ajuste de interletrado (550 se veía como negrita con la fuente del sistema).
  - Sin sombras ni filtros por fila.
- **Cola:** la canción actual tiene un degradado, una barra de acento y un filo de luz.
- **Reproductor:**
  - El botón principal tiene un halo del color de la canción solo mientras suena.
  - La portada se eleva 2 px al pasar el puntero (Motion `whileHover`, desactivado con movimiento reducido o calidad baja).

## Modo Cine: Atmosphere (Immersive)

Primero se auditó el estado existente: fundido de portadas a dos capas, fondo con la portada desenfocada y deriva, halo y reacción al audio real, inclinación ≤ 3°, letras sincronizadas con atenuación por distancia, visualizador opcional (`AnalyserNode`) y la política `resolveEffects`. Todo eso se conserva; no hubo reconstrucción.

| Añadido | Detalle |
|---|---|
| Aurora | Dos bandas de gradiente con el tono de la portada y tonos complementarios. Deriva lenta (34/46 s, solo `transform`) en pausa cuando no suena. Respiración con `--energy` (audio real) sobre la opacidad del contenedor. Intensidad según la preferencia de ambiente e intensidad Sutil/Inmersiva. Sin capa en calidad baja; estática con movimiento reducido |
| Portada | Sombra ambiental del color de la portada, filo luminoso y flotación de ±3 px en 9 s mientras suena (solo `transform`) |
| Metadatos | Antetítulo «Escuchando ahora» y entrada escalonada con Motion (60 ms) en lugar de keyframes CSS |
| Entrada a Cine | Escala breve y opacidad con Motion; instantánea con movimiento reducido |
| Letras | La línea activa añade un resplandor del color de la portada. Las demás conservan la atenuación por distancia (mínimo 0,55) |
| Visualizador | Sin cambios (sigue siendo opcional y discreto) |

## Pruebas

- **Vitest:** 232/232. Nuevo `app/Atmosphere.test.tsx`:
  - Aurora presente sin tocar el audio, la posición ni las preferencias.
  - Sin aurora en calidad baja.
  - Metadatos visibles al instante con movimiento reducido.
  - Halo del botón solo mientras suena.
- **TypeScript, lint y build:** correctos. El lint mantiene sus 2 advertencias anteriores.
- **QA visual:** en `docs/qa/2026-10-18-aurora/after/` (capturas locales, no versionadas).

## Cómo probar manualmente

1. **Tema oscuro, modo normal:** reproduce una canción. El fondo, la barra superior y el panel derecho toman el color de la portada; el botón ▶ muestra un halo mientras suena. Selecciona filas para ver la nueva selección.
2. **Cine (botón de claqueta):**
   - En Portada, observa la aurora, la flotación y la entrada escalonada al cambiar de canción.
   - En Letras, observa el resplandor de la línea activa.
3. **Personalizar en Cine:**
   - «Intensidad» en Inmersiva aumenta la aurora; en Desactivada la detiene.
   - «Calidad» en Baja retira la capa.
4. **Movimiento reducido del sistema:** actívalo con la app abierta; las animaciones pasan a ser instantáneas.

## Riesgos y pendientes

- **Coste de pintado:** la aurora añade dos capas grandes con gradientes (sin `blur`). No se ha medido en un equipo modesto real; la calidad automática la retira en equipos modestos detectados.
- **Pendiente de este refinamiento:**
  - No hay toasts en la app, así que no se hizo nada con ellos.
  - El diálogo de Apariencia no se rediseñó (solo hereda tokens).
  - Falta comprobar en Safari y Firefox.
