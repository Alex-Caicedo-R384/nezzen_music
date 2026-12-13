# Estado de continuación — 16 de octubre de 2026

> Actualización del 17 de octubre: **E2 (letras) implementada y verificada**. Este documento conserva el cierre histórico de E1; el estado vigente está en [E2_LYRICS.md](E2_LYRICS.md). Cine (E3) sigue pendiente.

La sesión anterior se interrumpió después de una prueba de búsqueda y cola con la biblioteca real. Se recuperó ese contexto del adjunto y se conservó el trabajo existente en `develop`. Esta continuación corrige y verifica el núcleo de **E1 (búsqueda y cola)**; **E2 y E3 siguen pendientes**.

## Cambios de esta continuación

- **Buscador global:** clic simple localiza y selecciona sin reproducir; espera 350 ms para distinguir el doble clic. El doble clic, el botón de reproducción y Mayús+Intro reproducen con la biblioteca completa como contexto. Intro localiza inmediatamente. Cerrar, cambiar consulta o desmontar cancela el clic pendiente.
- **Fila localizada:** el resaltado termina a los 2,4 s; la selección permanece. Los filtros guardados se conservan y se pueden recuperar tras el revelado temporal.
- **Cola automática:** conserva el orden de la colección y la canción elegida sin reiniciar el audio cuando llegan los IDs. «A continuación» mantiene su prioridad FIFO; «al final» permanece al final, también en aleatorio. Las ediciones hechas durante la carga se conservan. Mover una entrada entre esos bloques cambia su prioridad según su nueva posición.
- **Orden visible:** el panel sigue el orden efectivo de reproducción, incluso al mover manuales entre canciones automáticas; sus encabezados describen bloques contiguos.
- **Errores de colección:** el panel informa la preparación y cualquier fallo o truncamiento. Si no llega una colección completa, conserva la canción y las entradas manuales en vez de presentar una cola parcial como completa. Volver a reproducir desde la biblioteca reintenta la carga.
- **Localización backend:** SQLite calcula posición y total mediante funciones de ventana, sin transferir todos los IDs a Python ni limitar la localización a 100.000 filas. Se conservan filtros, orden estable, desempate por ID y nulos al final.
- **Búsqueda tras renombrar:** actualiza el nombre del archivo indexado conservando título, artista, álbum, artista del álbum y género; no necesita descargar de nuevo el audio.
- **Aislamiento entre cuentas:** vaciar la caché de cola cancela lotes pendientes e invalida respuestas antiguas. Una respuesta anterior al cierre de sesión no vuelve a poblar los metadatos ni bloquea peticiones nuevas.

Buscar, filtrar, ordenar o cambiar de vista después de iniciar reproducción conserva la cola capturada. Los metadatos se resuelven por ID y se actualizan tras enriquecimiento; la cola no depende de copias antiguas del título o de la portada.

## Archivos de código y pruebas modificados

Backend:

- `backend/app/api/tracks.py`
- `backend/app/services/library/queries.py`
- `backend/app/services/scanner/drive_sync.py`
- `backend/tests/test_search_queue.py`
- `backend/tests/test_enrichment.py`

Frontend:

- `frontend/src/features/search/CommandPalette.tsx`
- `frontend/src/features/search/CommandPalette.test.tsx` (nuevo)
- `frontend/src/features/library/TrackTable.tsx`
- `frontend/src/features/player/actions.ts`
- `frontend/src/features/player/actions.test.ts` (nuevo)
- `frontend/src/features/player/playerStore.ts`
- `frontend/src/features/player/QueuePanel.tsx`
- `frontend/src/features/player/QueuePanel.test.tsx` (nuevo)
- `frontend/src/features/player/queueMeta.ts`
- `frontend/src/features/player/queueMeta.test.ts` (nuevo)
- `frontend/src/app/Player.test.tsx`

Muchos archivos ya estaban sin seguimiento o modificados antes de esta sesión. Esta lista identifica el alcance de la continuación, no atribuye todos sus contenidos a ella.

## Verificación ejecutada

Pruebas de regresión reproducidas antes de corregir: gestos de búsqueda/cancelación, duración del resaltado, orden manual durante carga y aleatorio, orden del panel, respuestas tardías de metadatos, truncamiento, fila 100.001 y renombrados con etiquetas.

| Verificación | Resultado |
|---|---|
| `docker compose exec -T backend python -m pytest -q` | 181 pruebas aprobadas; SQLite temporal y Drive simulado |
| `cd frontend && npm test -- --reporter=dot` | 100 pruebas aprobadas, 7 archivos |
| `cd frontend && npm run build` | Tipos y compilación de producción aprobados |
| `cd frontend && npm run lint` | Sin errores; un aviso previo de Fast Refresh en `columns.tsx` |
| Revisión independiente de las correcciones | Hallazgos de orden reproducidos, corregidos y comprobados |
| Playwright, escritorio 1440×900 y móvil 390×844 | 400 canciones sintéticas, API interceptada, sin errores de ejecución ni desbordamiento horizontal móvil |

Playwright comprobó clic sin reproducción, desplazamiento a una fila fuera de la primera página, selección, fin del resaltado, doble clic con cola de 400 canciones, búsqueda posterior sin alterar cola/audio, aviso de truncamiento y drawer móvil. El audio de QA era WAV silencioso sintético. Capturas: [escritorio](qa/2026-10-16-e1/e1-desktop.png) y [móvil](qa/2026-10-16-e1/e1-mobile.png).

Persisten avisos previos de `flushSync` del virtualizador durante Vitest, de deprecación Starlette/httpx y de bundle JS de unos 769 kB. No impidieron las verificaciones indicadas.

**No se repitió en esta sesión la reproducción de MP3/FLAC reales ni una conexión nueva a Google.** Los resultados reales de la Entrega D en `V2_REACT_PYTHON.md` son antecedentes, no pruebas ejecutadas ahora. No se modificaron música, credenciales, configuración local ni preferencias reales para QA. Sin commits, push ni despliegues.

## Pendientes y límites

- **E2 — letras:** existen `Lyrics` y la migración `0005`; faltan extracción incrustada, lectura de LRC autorizado en Drive, importación/correcciones locales, parser LRC, endpoints, sincronización con posición real y preferencias/interfaz. No hay letras operativas todavía.
- **E3 — modo cine:** pendiente; tampoco hay visualizador basado en `AnalyserNode`. Debe reutilizar el mismo elemento de audio y comenzar después de validar E2.
- **Colecciones:** favoritos, playlists importadas y top de reproducciones Musicolet están implementados en V2 con persistencia local por cuenta. Crear/editar playlists desde selección de canciones, estadísticas de reproducción nativas y playlists inteligentes siguen pendientes.
- **Cuatro descargas completas:** no ejecutadas aquí. El adjunto menciona cuatro archivos y aproximadamente 123 MB, pero no contiene sus IDs verificables. Recuperar exactamente esos IDs y revalidar la lista con el servicio de autorización existente; nunca extenderla a otros archivos.
- **Bibliotecas muy grandes:** `/tracks/ids` limita la cola a 100.000 IDs y comunica el total real. El frontend avisa y conserva la cola provisional si la colección excede ese límite; no afirma haber incluido todo.
- **Persistencia:** `player.queue` tiene un límite de 1 MiB. Las colas UUID muy grandes pueden excederlo, especialmente con aleatorio; las regresiones actuales cubren 4.500 IDs backend y 5.000 frontend, no restauración de 100.000 canciones.
- El historial de navegación conserva hasta 200 entradas y el panel muestra las últimas 50; no equivale a estadísticas de escucha permanentes.

## Validación manual con tu biblioteca

1. Comprueba los servicios con `docker compose ps`. Si ya están activos, el código se recarga automáticamente. Abre **http://127.0.0.1:5173**.
2. En «Todas las canciones», observa el contador y abre **Ctrl+K**. Busca `rise` si existe, o parte de un título conocido. Deben aparecer coincidencias de toda la biblioteca.
3. Haz un clic en un resultado. Tras unos 350 ms se cierra el buscador, la tabla se desplaza y selecciona la canción. El contador se conserva y no debe iniciarse ni cambiar el audio. El resaltado se retira a los 2,4 s.
4. Aplica un filtro de tabla que oculte esa canción y localízala otra vez con Ctrl+K. Debe aparecer el revelado temporal. «Volver a mis filtros» recupera tu filtro anterior.
5. Haz doble clic en una canción intermedia. Abre **Cola**: el contador debe corresponder a la colección completa, la actual debe ser la elegida y **Siguiente** debe seguir su orden. Cambia de vista o busca otro título: cola y reproducción deben continuar.
6. Activa aleatorio. Avanza varias canciones y usa **Anterior**; debe seguir el historial. Desactívalo para volver al orden normal desde la actual. Comprueba también los tres estados de repetición.
7. Añade canciones «a continuación» y «al final»; reordénalas. Comprueba que el panel y **Siguiente** coinciden. Recarga la página: la cola debe restaurarse en pausa, sin iniciar audio sola.
8. Reproduce un MP3 y un FLAC conocidos y prueba seek, pausa y velocidad individual. Esta comprobación real queda pendiente del usuario; no forma parte de los resultados automatizados de esta continuación.

Para retomar desarrollo, empezar por **E2** a partir del modelo existente, con pruebas sintéticas de letras y LRC; validar esa entrega antes de implementar cine.
