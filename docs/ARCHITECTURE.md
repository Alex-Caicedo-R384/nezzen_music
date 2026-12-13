# Arquitectura

> **V2 (vigente):** aplicación web local React + FastAPI en Docker con Google Drive API como fuente. Arquitectura, decisiones (scope `drive.readonly`, tokens fuera de SQLite, IDs de Drive como identificadores estables, sincronización incremental con Changes API, `LIKE` normalizado en lugar de FTS5, fechas UTC con zona) y limitaciones en [V2_REACT_PYTHON.md](V2_REACT_PYTHON.md).

Para E1, tabla, localización y cola comparten filtros y orden SQL estable. La localización calcula posición con funciones de ventana en SQLite; la cola captura IDs y resuelve metadatos mediante una caché separada que invalida respuestas antiguas al cambiar de cuenta. Las acciones manuales realizadas durante la carga se conservan y el panel sigue el orden efectivo. Estado y límites en [E1_STATUS.md](E1_STATUS.md).

E2 reutiliza la tabla `lyrics` de la migración `0005`, con parser LRC y extracción Mutagen separados de resolución/persistencia. GET consulta SQLite; refresh lee fuentes acotadas y revalida Drive, canción, sesión y revisión antes de guardar. Correcciones manuales prevalecen, y LRC/ausencia incluyen nombre y carpeta en su huella. React comparte consultas por cuenta/pista y usa `audio.currentTime` del AudioEngine único en panel, drawer y expandido. Detalles y límites en [E2_LYRICS.md](E2_LYRICS.md).

Colecciones (migración `0006`): favoritos, playlists y conteos de reproducciones son locales y por cuenta. La importación de Musicolet toma CSV legibles, previsualiza emparejamientos normalizados por título/artista/álbum, y solo aplica coincidencias únicas tras confirmación; no fusiona IDs ni toca etiquetas/archivos de Drive. Los playlists con nombre ya existente se importan con sufijo Musicolet para preservar lo anterior. Estadísticas importadas no se mezclan con las escuchas futuras de Nezzen.

## Evolución visual V2: Tailwind y Motion

El stack visual obligatorio conserva React + TypeScript, Tailwind CSS como base de tokens, componentes y responsive, y Motion for React para transiciones coordinadas. Ambos ya están instalados (Tailwind 4.3.3 y Motion 14.3.0). La primera implementación (política `lib/motion.ts` + `UiMotionProvider`, tokens y las siete zonas) está descrita en [VISUAL_SYSTEM.md](VISUAL_SYSTEM.md). Decisión: una sola política combina `prefers-reduced-motion` (reactivo) con las preferencias de Cine existentes y es el único escritor de `data-effects`; Motion anima solo opacity/transform y nunca filas virtualizadas ni el `<audio>`. CSS mantiene materiales complejos y efectos especializados. Las animaciones no controlan el motor de audio ni la geometría de las filas virtualizadas; comparten las preferencias existentes de calidad, intensidad y movimiento reducido. Validación con datos sintéticos, sin modificar la cuenta real.

La arquitectura C#/.NET de las fases 1–2 (escáner incremental de escritorio) se retiró del árbol; queda en el historial de Git.

### Editor individual (21-10-2026)

`services/editor` concentra búsquedas y edición; `api/editor.py` valida/delega.
`features/editor` se carga bajo demanda desde el menú de fila o el inspector. No
hay nuevos procesos automáticos ni cambios en AudioEngine. Un token opaco de
preview, ligado a cuenta/pista/destino/revisión, caduca en 10 minutos y se consume
una sola vez. Se conservan como máximo ocho previews. Solo llegan al escritor
las etiquetas marcadas; el usuario confirma por separado.

Mutagen modifica temporales MP3/FLAC (hasta 256 MiB), conservando campos ajenos,
portadas no frontales, versión ID3v2.3/4 y el tráiler ID3v1. ID3v2.2 se rechaza,
sin conversiones silenciosas. Al seleccionar letras en MP3 se sustituyen USLT
y SYLT (incluidas otras versiones); la confirmación lo indica. Así las letras
sincronizadas antiguas no prevalecen sobre el LRC nuevo. Portadas: PNG/JPEG, 4 MiB/4 megapíxeles; metadatos:
16 MiB; letras: 128 KiB. Una edición concurrente por proceso (despliegue actual:
un worker). Descarga/subida Drive por bloques de 256 KiB, sin buffering del audio
completo. Temporales en el disco `/tmp` del contenedor, nunca en un tmpfs en VPS
pequeñas. Se liberan al finalizar o fallar la petición; una terminación forzada
del proceso puede dejar temporales hasta que el contenedor se retire.

Drive exige `drive.file`, `capabilities.canEdit`, checksum y ETag. Un PATCH al
mismo ID lleva If-Match; nunca se reintenta ciegamente una escritura incierta.
Se revalidan sesión y revisión antes de subir; se invalida la precarga anterior
(incluida la que esté en curso). La UI impide guardar sobre la canción actual.
La conexión `drive.readonly` existente no se amplía: el Picker de redirección
solo permite `drive.file`, sin combinar scopes. En esa conexión se ofrece edición
local: se selecciona un archivo y se descarga el resultado, sin sobrescribir el
original ni registrar duplicados en la biblioteca. Los valores anteriores del
preview local corresponden al registro de biblioteca, no al archivo subido.
No se fija ni conserva ninguna revisión adicional en Drive; su política normal
de versiones sigue siendo responsabilidad de Google.

Búsquedas solo explícitas: MusicBrainz (máximo una petición/1,1 s), Cover Art
Archive, LRCLIB y LyricsPlus V2. Se limita tamaño, tiempo y destinos HTTPS de las
respuestas. Los tiempos de palabras se convierten fielmente a Enhanced LRC; no se
estiman ni se usa IA. El proveedor puede devolver solo líneas o no encontrar letra.
El visor usa el reloj existente o un deslizador manual, sin un segundo `<audio>`.

Referencias: [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API),
[Cover Art Archive](https://musicbrainz.org/doc/Cover_Art_Archive/API),
[LyricsPlus V2](https://github.com/ibratabian17/LyricsPlus/blob/gelato/docs/endpoints.md),
[Picker y scopes](https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker).
[WordByWord](https://github.com/mbs0ft/WordByWord) se estudió como referencia de
búsqueda manual y preview; no se identificó licencia de reutilización y no se
copió código. Las letras y portadas mantienen los derechos de sus titulares.
## Runtime local Windows — 24-10-2026

Además de Compose, `app.local` ofrece un servidor Uvicorn único en loopback,
React compilado servido por FastAPI y lanzador `pythonw` con pystray. Se usa el
navegador existente para evitar empaquetar otro motor. No hay watchers, recarga
ni proceso Node al usarlo. El bloqueo de archivo del SO evita instancias dobles;
el socket se reserva antes de migrar SQLite. Salir cierra el mismo proceso que
contiene el backend (cierre graceful y límite de 25 s para bloqueos).

Los datos y configuración viven en LocalAppData, con ACL privada; tokens DPAPI
por usuario en Windows y archivos 0600 en Docker/Linux. No se cambia el esquema
ni se copian datos automáticamente entre runtimes. El origen, callback y
directorio estático quedan fijados por el lanzador. El modo local desactiva la
cola automática por defecto sin escribir preferencias por cuenta y evita
enumerar el catálogo cuando ese interruptor está apagado. Las acciones manuales
existentes permanecen disponibles; la cola completa requiere habilitar de nuevo
el interruptor. Instalación, migración, límites y evidencia en
[WINDOWS_LOCAL.md](WINDOWS_LOCAL.md).

## Metadatos automáticos y letras de Cine (15-11-2026)

- **Cola automática activa también en el modo local de Windows** (`app/local/config.py`): antes el instalador la dejaba apagada y los metadatos solo se leían a petición. Se desactiva de forma explícita con `NEZZEN_ENRICH_AUTO=false`.
- **El presupuesto de transferencia por sesión limita solo la prioridad `low`** (relleno de canciones antiguas). Las prioridades `high`/`medium` —visibles, en reproducción y recién sincronizadas— se procesan aunque el presupuesto esté agotado, para que lo nuevo llegue con metadatos sin intervención. Consecuencia asumida: una primera sincronización grande lee todas sus canciones (lecturas parciales) sin pausa por presupuesto. La pausa del usuario, la de autorización y el backoff siguen deteniendo todo.
- **Letras de Cine**: barra sin cromo en una sola fila, estado en una línea discreta, mismo grosor en todas las líneas (la activa no reajusta el texto), línea activa anclada al 40 % de la altura (`CINEMA_ACTIVE_ANCHOR`), desenfoque por distancia, puntos animados en las pausas instrumentales y barrido suave por palabra. Se mantiene el mínimo de opacidad 0,55.
- **Lo nuevo aparece ya con metadatos** (`enrich_hide_pending_seconds`, 600 s en el modo local; 0 = desactivado): una canción recién incorporada y aún `pending` no se lista hasta que la cola la lee; pasado el plazo se muestra igualmente con su nombre de archivo, y el filtro explícito de metadatos siempre la enseña. El frontend recarga la lista cuando llegan canciones leídas que no estaban en ninguna página cargada.
- **Precarga de letras** (`useLyricsPrefetch`): la letra de la canción que suena se resuelve al empezar y la de la siguiente a los 4 s, con la misma clave de caché que el panel; abrir Letras o Cine no espera a Drive. Coste: una lectura parcial por canción reproducida aunque no se abran las letras.
- **Caché en disco del inicio de las canciones** (`audio_head_disk_cache_mb`, 2048 en el modo local; 0 = solo memoria): el primer MiB de cada canción precargada o reproducida desde el inicio se guarda en `cache/heads/<cuenta>/` con tope total y descarte de lo menos usado. Lo ya escuchado arranca sin esperar a Drive incluso tras reiniciar. Es solo caché (borrable; un archivo modificado no reutiliza datos viejos; una edición confirmada la invalida). Se descartó un segundo `<audio>` y volver a persistir letras: la precarga de letras ya cubre esa espera.
