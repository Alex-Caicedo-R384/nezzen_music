# Investigación y corrección del cambio de pista

Objetivo: comparar clic directo, Next, Previous y ended hasta `playing`, corregir únicamente causas comprobadas y el salto de portada en Cine.

Restricciones: develop y cambios previos conservados; sin commits/push, cuenta real, nuevas dependencias, segundo audio ni crossfade. El servidor de QA usa puerto 5175 y proxy inválido; navegador sin sesión, API interceptada íntegramente. Backend se prueba con SQLite temporal y Drive simulado.

- [x] Trazar acciones, cola, efectos del audio, persistencia y streaming. Persistencia diferida no bloquea; clic directo empieza con una entrada provisional, controles usan cola completa.
- [ ] Instrumentar eventos del navegador y medir recorridos equivalentes frío/caliente. Guardar muestras crudas, no medir esperas de Playwright como audio.
- [ ] Reproducir en ASGI aislado la espera por precarga incompleta frente a stream progresivo; medir tiempos y bytes.
- [ ] Escribir regresiones que fallen para cada causa y aplicar correcciones mínimas; cubrir promesas obsoletas/cambios rápidos, shuffle/repeat y controles.
- [ ] Corregir portada: regresión loading→playing, primer fotograma neutro y pausa que conserva fase.
- [ ] Repetir benchmarks, pruebas relevantes y suites requeridas, revisar diff propio y documentar evidencia y límites.

Decisiones: se trabaja en el develop existente por instrucción del proyecto, sin worktree que omitiría cambios no versionados. Medidas históricas de PLAYBACK_LATENCY no se toman como demostración de causalidad. No se altera precarga sin medir transferencia y reutilización. Este plan ejecuta la corrección ya solicitada por el usuario.
