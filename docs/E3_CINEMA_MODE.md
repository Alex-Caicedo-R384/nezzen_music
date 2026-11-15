# E3 — Modo Cine

Estado: implementado en `develop` sin commits. Prioridad de diseño aplicada: Portada (principal), Letras (principal), visualizador (complemento opcional). El modo mixto no se implementó: la vista Letras ya muestra una portada pequeña opcional y un tercer modo habría duplicado componentes sin mejorar la experiencia.

## Arquitectura

| Pieza | Archivo | Responsabilidad |
|---|---|---|
| Estado visual | `features/cinema/cinemaStore.ts` | `open` y `mode` (`cover` / `lyrics`). Separado de `playerStore`: abrir, cerrar o cambiar de modo nunca toca reproducción, cola ni velocidad. |
| Superficie | `features/cinema/Cinema.tsx` | Diálogo Radix a pantalla completa (foco atrapado y restaurado, Escape), escena, selector de modos, transporte, panel de personalización. |
| Preferencias | `features/cinema/useCinemaSettings.ts` | Clave `cinema.settings` del sistema de preferencias existente (`/api/preferences`), por cuenta, validada y saneada en cliente; PUT serializados. |
| Inactividad | `features/cinema/useCinemaIdle.ts` | Oculta los controles tras N s; nunca mientras haya foco o puntero dentro de ellos. |
| Ambiente | `features/library/ambient.ts` (reutilizado) | Tono y croma de la miniatura ya cacheada; `@property` interpola `--cinema-h/c` en 1 s. |
| Fondo | `CinemaBackdrop` en `Cinema.tsx` | La misma URL `artworkUrl(track,'thumb')` desenfocada y oscurecida (caché HTTP del navegador; no se consulta Drive). |
| Letras | `features/lyrics/LyricsContent.tsx` (`variant="cinema"`) | Mismo motor E2: sincronización, desfase, seek por línea, importación y edición. Solo cambia la apariencia. |
| Análisis | `features/cinema/audioAnalysis.ts` | Grafo Web Audio opcional sobre el `<audio>` único. |
| Visualizador | `features/cinema/AudioVisualizer.tsx`, `canvasFrame.ts` | Canvas a ≤30 fps con `requestAnimationFrame`; barras logarítmicas u onda. |
| Estilos y tokens | `features/cinema/cinema.css` | Tokens `--cinema-*` (color, tiempos, easing, ambiente, desenfoque, escala de portada). |

### Reutilización del audio

- Sigue existiendo un solo `HTMLAudioElement`, el de `AudioEngine` en el shell. Cine nunca lo monta ni lo desmonta.
- `registerAudioElement` solo registra el elemento. El `AudioContext` y el único `MediaElementAudioSourceNode` (en un `WeakMap`, nunca dos por elemento) se crean al activar el visualizador.
- El source se conecta a `destination` y en paralelo al `AnalyserNode`. Volumen, mute y `playbackRate` siguen aplicándose en el elemento.
- Si Web Audio falla o no existe, el visualizador se desactiva con un mensaje y la reproducción sigue.
- Al cerrar Cine se desconecta el analizador y se libera el contexto. En segundo plano no se dibuja (`document.hidden`).

### Entrada y salida

- Botón «Abrir modo cine» en el reproductor inferior (escritorio y móvil).
- Botón en el reproductor expandido (lo cierra y abre Cine).
- Menú **Ver → Modo cine**.
- **Ctrl+Mayús+F** (⌘ en macOS), que también alterna.
- Pantalla completa opcional con Fullscreen API. Si se rechaza o no existe, Cine sigue en la ventana con un aviso.
- Escape cierra primero el panel de ajustes, después sale de pantalla completa y por último sale de Cine. Cerrar Cine no detiene el reproductor.

## Modo Portada

- Portada protagonista sin deformación (`aspect-ratio: 1` + `object-fit: contain`).
- Título, artista, álbum, próxima canción real (`upcoming()[0]`, respeta Shuffle y Repeat) e información técnica opcional (códec, kbps, kHz, bits).
- Fondo de tres capas: portada desenfocada, gradientes OKLCH del color dominante y velo oscuro para el contraste del texto (#f3f0ed sobre fondo ≤ L 0,35).
- Sin portada: disco tenue y ambiente neutro.
- Al cambiar de canción, portada y texto entran con `cinema-reveal` (380 ms) y el color transiciona en 1 s.
- Escritorio: dos columnas. Tableta vertical y móvil: apilado.

## Modo Letras

- Es el renderer E2 con `variant="cinema"`: línea activa en blanco cálido y peso 650, líneas inactivas en #b5afac (legibles, no transparentes) y desplazamiento suave centrado.
- Tiempo, desfase y búsqueda vienen del reproductor y de E2. No existe una segunda lógica de sincronización.
- La vista se mantiene montada al volver a Portada, así que el editor y el estado no se reinician.
- Letras sin marcas: texto completo con desplazamiento manual, sin resaltado simulado.
- Sin letras: estado con acceso real a «Importar o corregir letra» y «Buscar de nuevo».
- Corrección E3: el auto-scroll de E2 calculaba el destino restando `region.offsetTop` a un `offsetTop` que ya era relativo a la región. Desplazaba de menos cuando había contenido encima, sobre todo en móvil. Ahora usa geometría relativa a la región.

## Visualizador (opcional)

- Se activa en **Personalizar → Visualizador sutil**. Estilos: Frecuencias (48 bandas logarítmicas sobre el 70 % inferior del espectro) u Onda. La sensibilidad (0,5–2×) solo escala muestras reales: el silencio sigue dibujándose vacío.
- Se desactiva con movimiento reducido del sistema o con la preferencia de animaciones reducidas.

## Preferencias (`cinema.settings`)

| Grupo | Preferencias |
|---|---|
| Letras | Tipografía (sans, serif o mono), tamaño (24–72 px), alineación, resaltado (55–100 %), interlineado (1,2–2,2), seguir automáticamente, portada pequeña. |
| Ambiente y controles | Vista inicial (Portada o Letras), tamaño de portada (70–115 %), luz ambiental (0–100 %), desenfoque (0–100 %), próxima canción, información técnica, animaciones reducidas, ocultar controles tras N s (0 = nunca). |
| Sonido en imagen | Visualizador activo, forma y sensibilidad. |

El desfase de sincronización sigue siendo por canción (E2, en «Letra y desfase»). No se añadieron claves ni tablas en el backend: el endpoint genérico existente ya limita el tamaño y aísla por cuenta (`tests/test_cinema_preferences.py`).

## Pruebas

| Comando | Resultado |
|---|---|
| `npx tsc -b` | sin errores |
| `npm run lint` (oxlint) | sin errores; persiste un aviso previo en `columns.tsx` |
| `npx vitest run` | **173 aprobadas**, 17 archivos (133 de E2 + 40 nuevas) |
| `npm run build` | correcto; persiste el aviso previo de tamaño del chunk |
| `pytest` | **no ejecutado en esta sesión**: Docker Desktop no respondía y no hay `pip`/`venv` local. Los únicos cambios de backend de E3 son la clave permitida `cinema.settings` y su prueba. Pendiente: `docker compose exec -T backend python -m pytest -q`. |

Cobertura nueva: estado de Cine, inactividad y foco, saneamiento y persistencia de preferencias, apertura con canción sonando, cierre sin detener el audio, Portada ⇄ Letras conservando editor, posición y velocidad, seek desde línea con desfase, volumen y mute, rechazo de Fullscreen, Ctrl+Mayús+F, vista inicial guardada, información técnica, grafo de audio (un source por elemento, StrictMode, liberación, fallo de Web Audio), y barras y onda derivadas de muestras.

### QA visual (Chromium headless con Playwright)

Se usó el frontend real en Vite con la API interceptada: portada PNG generada, tono WAV sintético de 60 s con Range 206 y LRC inventado. **No se usaron música ni letras reales.** Capturas y `report.json` en [`qa/2026-10-17-e3/`](qa/2026-10-17-e3/). Hay 23 comprobaciones, todas correctas:

- Portada y Letras sin desbordes a 1920×1080, 1440×900, 1024×768, 768×1024 y 390×844.
- Un único `<audio>` que sigue sonando al abrir Cine, al cambiar de modo y al salir con Escape. Dos peticiones de stream en total.
- Línea activa sincronizada y clic en una línea que lleva a 0:22.
- Visualizador con audio realmente decodificado: el canvas dibuja picos que coinciden con los tonos del WAV (60, 220, 330 y 1320 Hz) y cae a casi vacío en pausa. Volumen, mute y velocidad intactos.
- Controles ocultos a los 6 s y visibles otra vez al mover el ratón. Estado sin portada y sin letras.

## Limitaciones y validación manual pendiente

- **Letras reales de Google Drive** (incrustadas y LRC hermanos): siguen sin verificarse con una biblioteca real, como en E2.
- **Visualizador con MP3/FLAC reales vía Drive**: verificado solo con WAV sintético en Chromium. Falta comprobarlo con streaming real, Firefox y Safari. Safari puede exigir un gesto antes de reanudar el `AudioContext`.
- La ausencia de CORS en el stream es un requisito: se sirve desde el mismo origen. Si algún día se sirviera desde otro origen, el analizador devolvería ceros.
- Fullscreen real en escritorio y móvil (iOS no permite `requestFullscreen` sobre elementos arbitrarios; se usa el fallback en ventana).
- `pytest` debe ejecutarse cuando Docker esté disponible.
- El aviso previo de tamaño del bundle no se abordó.

## Cómo usarlo

1. Reproduce una canción.
2. Pulsa el icono de claqueta del reproductor, usa **Ver → Modo cine** o pulsa **Ctrl+Mayús+F**.
3. Alterna **Portada / Letras** en el selector superior (o con ←/→ cuando tenga el foco).
4. Haz clic en una línea sincronizada para ir a ese momento.
5. **Personalizar** (icono de ajustes) abre tipografía, ambiente, vista inicial y visualizador. Los cambios se guardan en tu cuenta.
6. El icono de pantalla completa la activa. **Esc** sale de ella y otra pulsación de Esc sale de Cine. La música sigue sonando.

---

# Mejora visual (continuación E3, 18-10-2026)

Plan aprobado con ajustes del usuario. Se mantuvieron el diseño y todas las funciones; solo se mejoró la presentación.

## Arquitectura de efectos

| Pieza | Archivo | Papel |
|---|---|---|
| Resolución de efectos | `features/cinema/effects.ts` | Función pura: calidad × intensidad × movimiento reducido × equipo → capacidades (`react`, `reactFps`, `drift`, `tilt`, `backdrop`, `transitions`, `level`) |
| Bucle compartido | `features/cinema/audioFrames.ts` | **Un solo** `requestAnimationFrame` para visualizador y reacción, con frecuencia propia por consumidor. Se detiene sin consumidores y con la pestaña oculta. Lleva el recuento de consumidores del analizador (`claimAnalysis`): la derivación se desconecta cuando el último la suelta |
| Reacción ambiental | `subscribeEnergy` en `audioFrames.ts` | Escribe `--energy` en la escena sin pasar por React. Mide el pulso sobre la media reciente de graves, con un calentamiento de ~1 s que evita el destello al abrir |
| Ambiente global | `features/library/ambient.ts` | Fuentes con prioridad: la canción que suena (2) gana a la selección del panel (1). El tono anterior se conserva hasta tener el nuevo (sin flash al acento) |
| Intensidad global | `useEffectsAttribute` en `useCinemaSettings.ts` | `data-effects="off"` en `<html>` si la intensidad es Desactivada o hay animaciones reducidas: apaga también las transiciones de la barra y del expandido |
| Movimiento compartido | `styles/index.css` | Tokens `--motion-*` y `--ease-out`, y keyframes `nz-art-in` y `nz-text-in`, usados por la barra, el expandido y Cine |

## Ajustes del usuario y cómo se cumplen

1. **Inclinación ≤ 3°** (`TILT_MAX_DEG`), solo con `(hover: hover) and (pointer: fine)`. Sin estado de React ni bucle propio, vuelve a 0 al salir. Se desactiva en táctiles, en calidad baja, con movimiento reducido y con intensidad Desactivada.
2. **Reacción al audio**: Alta a 30 Hz; Automática a 15 Hz, degradándose a baja si más del 25 % de los intervalos llegan con más de 50 ms de retraso o el equipo es modesto (≤ 4 núcleos, ≤ 4 GB o ahorro de datos); Baja, desactivada. Reutiliza el analizador existente y el bucle compartido; no crea bucles nuevos.
3. **Intensidad** (Desactivada / **Sutil** / Inmersiva), independiente de la calidad. Sutil = 1, Inmersiva = 1,8. La escala de la luz nunca supera el 3 %.
4. **Letras**: opacidad por distancia a la línea activa: 1, 0,84, 0,70 y 0,58 (0,70 sin línea activa). **Nunca baja de 0,55** (`lineOpacity.ts`, comprobado en pruebas y en el navegador). Una sombra de texto separa las letras de portadas muy claras.
5. Sin reconstrucción: los mismos componentes y controles, con las mismas etiquetas accesibles.
6. **Coherencia**: los mismos tiempos y curvas en la barra, el expandido y Cine. El color se interpola con `@property` (1–1,2 s), sin cambios bruscos.
7. **Limpieza**: al pausar, la reacción se suelta (`--energy` se borra) y la deriva se congela. Al cambiar de canción, el fondo usa dos capas como máximo y la saliente se retira. Al cerrar Cine, todos los consumidores se desmontan y la derivación se desconecta.
8. **Móvil y tableta**: sin inclinación táctil y con degradación automática por rendimiento. Las letras usan espaciadores internos en vez de padding (el padding fijaba una altura mínima y desbordaba sobre los controles).

## Efectos implementados

- **Reproductor normal**: el ambiente sigue a la canción en reproducción, la portada y los textos aparecen con fundido y desplazamiento breve, el progreso toma un tinte de la portada (el acento se mantiene al 55 % y no cambia en modo contraste), un brillo ambiental estático sin blur y una respuesta al pulsar el botón de reproducir.
- **Reproductor expandido**: las mismas transiciones de portada y texto, y la misma respuesta del botón.
- **Cine · Portada**: fundido cruzado del fondo desenfocado (filtro estático, nunca animado) y deriva lenta de 40 s (solo `transform`), halo de profundidad tras la portada, inclinación ≤ 3°, luz que late con los graves, entrada escalonada del título, el artista y el álbum, y progreso teñido.
- **Cine · Letras**: la línea activa crece un 3,5 % y gana peso y color, sin caja. Opacidad graduada con un mínimo de 0,55, fundido en los bordes con `mask-image` en vez de cortes, centrado preciso de la primera y la última línea, y fondo reactivo.

## Problemas encontrados y corregidos durante la QA

- La reacción medía la energía absoluta de graves: con un bajo sostenido la luz se quedaba fija al máximo. Ahora mide el pulso sobre la media reciente.
- Al abrir Cine había un destello de luz, porque el analizador recién conectado parte de silencio. Se añadió un calentamiento de ~1 s.
- `padding-block` de 34 dvh en las letras impedía encoger la región, que tapaba «Siguiente» en escritorio. Se sustituyó por espaciadores dentro del desplazamiento.
- `index.css` se inyecta después de `cinema.css`: a igual especificidad, la transición y la caja de `.nz-lyric-line` anulaban las de Cine. Las reglas de Cine llevan ahora el prefijo `.cinema`.

## Pruebas

| Comando | Resultado |
|---|---|
| `npx tsc -b` | sin errores |
| `npm run lint` | sin errores; persiste el aviso previo de `columns.tsx` |
| `npx vitest run` | **191 aprobadas**, 19 archivos |
| `npm run build` | correcto |

Pruebas nuevas:
- `effects.test.ts`: calidad, intensidad, movimiento reducido, inclinación y detección de equipos modestos.
- `audioFrames.test.ts`: un solo rAF, pestaña oculta, consumidores del analizador, pulso frente a tono sostenido, limpieza y degradación.
- Distancia y opacidad mínima de las líneas.
- Preferencias de calidad e intensidad.
- `data-effects` global.
- Liberación diferida del visualizador.

El backend no se modificó en esta fase (la última ejecución fue de 308 aprobadas).

### QA en Chromium headless con Playwright (datos sintéticos)

Se usaron la API interceptada, portadas generadas (una oscura y otra muy clara), un WAV con bombo de 90 Hz y letras LRC inventadas. No se usaron música ni letras reales.

- `after/qa-report.json`: **26/26** comprobaciones correctas y 0 errores de consola. Incluye un único bucle (60 llamadas/s con visualizador y reacción a la vez, 0/s tras cerrar), pulsos reales de `--energy`, ausencia de destello al abrir, limpieza al pausar, como máximo 2 capas de fondo, inclinación de 2,98°, ausencia de inclinación en táctil, movimiento reducido, intensidad Desactivada, letras centradas sin invadir los controles, opacidad ≥ 0,55, búsqueda desde una línea, velocidad, volumen, cola y barra tras cerrar Cine.
- `after/sizes/report.json`: **23/23** sin desbordes a 1920×1080, 1440×900, 1024×768, 768×1024 y 390×844.
- Capturas comparativas en `docs/qa/2026-10-18-e3-visual/{before,after}/` (capturas locales, no versionadas), con los mismos nombres: `player-*`, `expanded-*`, `cinema-cover-*`, `cinema-lyrics-*` y `*-light-*` (portada clara).

## Limitaciones

- **No verificado** en Safari, Firefox, dispositivos móviles reales ni con música real de Google Drive. Todo lo anterior procede de Chromium headless con audio sintético.
- La degradación automática se probó con tiempos simulados en pruebas unitarias. No se midió en un equipo modesto real.
- La emulación táctil de Playwright no genera `dblclick`; en la QA se despachó el evento. En un móvil real el doble toque lo genera.
- La reacción solo existe en Cine; en la barra normal el ambiente es estático (por diseño, para no crear el grafo de audio fuera de Cine).
