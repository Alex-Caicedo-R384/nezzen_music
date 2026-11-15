# Barra de progreso ondulada (WaveSeekBar)

Inspirada en la barra ondulada de Samsung One UI (idea visual; sin código ni recursos de Samsung). Un único componente, `components/ui/WaveSeekBar.tsx` con la geometría en `waveGeometry.ts`. Se usa en la barra inferior (`compact`), el reproductor expandido (`standard`) y el Modo Cine en Portada y Letras (`cinema`).

## Referencia y geometría (corrección One UI 9)

Referencias inspeccionadas: la foto de pbs.twimg.com (HHUfjEWaYAAL_MR) y la comparativa de sammyfans (one-ui-9-music-232). El artículo describe una «onda de espectro de color» con animaciones suaves al reproducir, pausar o cambiar de canción. La barra **no es una sinusoide**: es una línea base recta con una cinta translúcida encima.

| Elemento | Referencia (medida) | Implementación |
|---|---|---|
| Línea reproducida | Recta, color de la portada, mismo grosor que la pendiente | `line` de 4/4,5/5 px (compacta/estándar/cine) en `--seek-1` |
| Cinta | 2–3 capas translúcidas sobre la línea, 1–3 lomas anchas, crestas en pliegue; nace plana y se apaga antes del indicador; alto ≈ 2,5–3 × línea | `ribbonPath`: 3 capas con Catmull-Rom → Bézier, forma `0,3 + 0,7·raw^1,6` (crestas afiladas, valles con suelo), envolvente *smoothstep* |
| Escala de las lomas | ~2,5 lomas por barra | Longitud = 0,4 × ancho total (no del tramo reproducido): estable al avanzar y coherente a 200–1000 px |
| Color | Espectro de la portada: fuerte → vecino cálido → casi blanco | `--seek-1/2/3` desde `--ambient-h/c`; el acento solo entra si la portada es gris o no hay portada |
| Indicador | Círculo del color principal con anillo blanco, ≈ 3 × línea | `circle` en `--seek-1`, trazo blanco de 2,25 px |
| Pendiente | Línea gris translúcida recta, con un pequeño hueco tras el indicador | `line` con opacidad 0,3 y hueco de 4 px |

## Animación

- **Sonando:** las tres capas derivan despacio, a distinta velocidad y en sentidos opuestos, con un ciclo de unos 14 s, y la cinta «respira» un ±7 %. La forma se transforma sin desplazarse en bloque; el inicio y el indicador quedan anclados.
- **Pausa y reanudación:** al pausar, la cinta baja a su altura de reposo (70 %) en aproximadamente 1,7 s y el bucle se detiene. Al reanudar sube sin reiniciar la fase.
- **Arrastre:** la cinta queda congelada.
- **Movimiento reducido:** cinta estática y control intacto.
- **Implementación:** un bucle `requestAnimationFrame` a 30 fps que solo reescribe el atributo `d` de tres `<path>`, sin renders de React. La caja de layout es fija.

## Interacción y accesibilidad

- **Control:** es un `role="slider"` propio (`aria-valuenow/max/valuetext`, foco visible con teclado).
- **Puntero:** con Pointer Events (ratón, táctil y pluma) y un área de 28–34 px. El arrastre muestra la posición al instante y hace **un** seek al soltar, con el `seek` del store. Si cambia la canción a mitad de un arrastre, se cancela sin seek.
- **Teclado:**

  | Tecla | Acción |
  |---|---|
  | ← → | ±5 s |
  | Mayús + ← → | ±15 s |
  | RePág / AvPág | ±10 % |
  | Inicio / Fin | Principio / final |

- **Sin canción o duración 0/desconocida:** la barra queda desactivada (`aria-disabled`) y muestra «Sin canción».
- **Preferencias** (Apariencia, en `ui.appearance`):
  - Estilo Ondulada/Clásica e intensidad Suave/Media/Intensa.
  - Las preferencias anteriores adoptan Ondulada + Media sin perder nada más.

## Verificación

- **Vitest:** 256/256 tras la corrección One UI 9. Nuevas:
  - `WaveSeekBar.test.tsx` (17): geometría de la cinta (sobre la línea, altura acotada, estable al avanzar, 0 % y progreso corto, 200–1000 px, capas no idénticas, reposo), clic, arrastre con ratón y táctil, cambio de canción durante el arrastre, teclado, desactivada, horas, bucle solo al sonar, carga y clásica.
  - `app/SeekBar.test.tsx` (7): estados reales, MP3→FLAC, aleatorio, repetición y velocidad intactos, expandido y Cine, alternancia sin reiniciar, persistencia, preferencias antiguas, movimiento reducido y Apariencia.
- **QA en Chromium:** 87/87 con audio WAV real reproduciéndose y API sintética. Comparativas lado a lado con las referencias, v1→v6 (`docs/qa/2026-10-18-samsung/compare-*.png`, locales).
  - Cobertura: 1920, 1440, 1024 y 390 px × tres temas; estados Playing, Paused y Seeking; Cine en Portada y Letras; expandido; Clásica, Suave e Intensa; movimiento reducido.
  - Precisión: el indicador queda a menos de 1,5 px de `valor/duración`.
  - Coste del bucle: unos 9 ms/s de script y unas 34 recomposiciones/s.
- **Capturas:** `docs/qa/2026-10-18-seekbar/` (locales, ignoradas por Git).
