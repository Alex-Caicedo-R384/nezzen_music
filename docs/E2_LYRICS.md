# E2 — Letras

**E2 implementada y verificada el 17 de octubre de 2026**, después de retomar el corte por límite de uso. **E3 — modo cine sigue pendiente**; no se inició otra entrega durante este cierre.

## Comportamiento

La pestaña **Letras** consulta la canción que está sonando; si todavía no hay una canción actual, puede usar la seleccionada en la biblioteca. Se reutiliza el mismo módulo en el panel derecho, en el drawer móvil y en el reproductor expandido. Abrir o cerrar esas superficies conserva el elemento de audio, la cola, el volumen y la velocidad.

Las fuentes automáticas siguen este orden: letras incrustadas en el archivo, después un LRC de nombre coincidente en su misma carpeta de Drive. Una importación o corrección manual explícita se guarda en SQLite y prevalece hasta restablecer la fuente original. Nezzen nunca escribe etiquetas ni archivos en Drive.

No se conecta un proveedor externo, no se hace scraping y no se generan letras. Que una canción no tenga letras es un resultado válido; un fallo de red, permisos o formato debe mostrarse como error y no confundirse con ausencia.

## Lecturas y almacenamiento

- `GET /api/tracks/{id}/lyrics` solo consulta la caché local de la cuenta.
- Al abrir una letra todavía no consultada, el cliente pide resolverla mediante `POST /api/tracks/{id}/lyrics/refresh`. El backend reutiliza lecturas parciales Mutagen con el presupuesto de metadatos existente; este flujo no autoriza una descarga completa de audio.
- LRC y texto manual se limitan a **128 KiB UTF-8**. El listado de su carpeta se limita a **2.000 entradas**. Las coincidencias ambiguas no se eligen arbitrariamente.
- Los LRC de Drive admiten UTF-8, UTF-8 con BOM y UTF-16 con BOM; una codificación inválida debe producir un error explícito.
- `PUT /api/tracks/{id}/lyrics` guarda una importación/corrección; `PATCH` guarda el desfase local; `DELETE` restablece la fuente eliminando solo las letras locales de esa canción.
- Letras, offsets y ajustes pertenecen a la cuenta. Las lecturas tardías deben revalidar archivo y estado de caché para no sobrescribir una corrección manual ni datos de otra sesión.
- El enriquecimiento puede aprovechar las etiquetas ya leídas para guardar letras incrustadas sin otra transferencia. Un error de letras no debe destruir otros metadatos ni una letra previa válida.

## Sincronización

LRC soporta marcas por línea, fracciones de segundo, varias marcas para la misma línea y letras simultáneas. Los tiempos salen ordenados del backend. El resaltado y el seek usan la posición real de `audio.currentTime`; cambiar velocidad no requiere multiplicar los tiempos.

Hay dos desplazamientos distintos:

- `[offset:+N]` dentro del archivo **adelanta** los tiempos: el parser devuelve `timestamp - N`. Esta convención está [documentada por Paroles](https://github.com/Clarkkkk/paroles).
- El **desfase local de la interfaz**, entre −600.000 y +600.000 ms, es una corrección del usuario: positivo **retrasa**. Se compara `audio_ms - offset_ms` con los tiempos ya normalizados y se busca `(time_ms + offset_ms) / 1000`, con mínimo cero.

El scroll automático se puede suspender para leer otras líneas y reanudar con **Seguir canción**. Se respeta la preferencia del sistema de movimiento reducido. Las preferencias de fuente, tamaño, alineación y seguimiento se guardan por cuenta en `lyrics.settings`.

Las marcas SYLT de ID3 en milisegundos se convierten sin cambiar el texto humano ni sus tiempos. Si una letra comienza con corchetes que podrían confundirse con instrucciones LRC, la representación interna usa `[nezzen:literal-v1]`; no aparece en las líneas mostradas. SYLT expresado en frames MPEG se omite, sin aproximar una conversión.

## Seguridad y correcciones de revisión

- Una lectura parcial fallida o un LRC con bytes inválidos produce un error, nunca una declaración falsa de ausencia. Los textos anteriores válidos se conservan ante errores de lectura.
- Las lecturas automáticas revalidan metadatos de Drive antes y después, además de canción, sesión y revisión local al guardar. Si cambia el archivo durante la operación, se devuelve 409 y no se guarda una versión mezclada.
- Las correcciones manuales, el desfase y los resets concurrentes se conservan. La protección adicional del reset cuando aún no hay caché usa una generación en memoria, apropiada para el backend actual de un proceso.
- Las cachés LRC y de ausencia incluyen nombre de archivo y carpeta, además de la huella del audio. Renombrar o mover conserva la identidad de la canción pero invalida una asociación anterior con un LRC. Un cambio exclusivo del sidecar se descubre con **Buscar de nuevo**.
- La importación local decodifica estrictamente UTF-8 o UTF-16 con BOM. Un archivo con codificación inválida muestra un error y conserva el borrador; no se guarda texto sustituido por caracteres de reemplazo.
- Consultas y mutaciones se aíslan por cuenta y canción; las consultas anteriores se cancelan antes de publicar correcciones para que una respuesta tardía no sobrescriba lo que acaba de guardar el usuario.
- Al terminar una sincronización, se cancela cualquier consulta anterior de letras antes de releer la caché. Los distintos observadores comparten una sola renovación por cuenta/trabajo/estado, sin duplicar lecturas de Drive. El enriquecimiento también invalida las letras de las pistas actualizadas.
- En móvil, el panel lateral oculto no monta consultas de letras. Abrir varias superficies comparte la misma consulta.

## Archivos de E2

Backend:

- Nuevos: `app/api/lyrics.py`, `app/schemas/lyrics.py`, `app/services/lyrics/{parser,embedded,service}.py`, `app/services/metadata/fingerprint.py` y tres archivos `tests/test_lyrics_*.py`.
- Integración: `app/main.py`, `app/services/metadata/reader.py`, `app/services/enrichment/__init__.py` y `app/services/library/preferences.py`.

Frontend:

- Nuevos: `features/lyrics/{LyricsContent,LyricsEditor}.tsx`, `features/lyrics/{useLyrics,useLyricsSettings,cache,timing}.ts`, sus pruebas, `features/player/ExpandedPlayer.tsx` y `app/Lyrics.test.tsx`.
- Integración: `App.tsx`, `PlayerBar.tsx`, `RightPanel.tsx`, `MobileDrawers.tsx`, `uiStore.ts`, hooks de enriquecimiento/sincronización, API/tipos, mock de pruebas y estilos.

Sin migraciones ni dependencias nuevas. No se realizaron commits, push, despliegues ni escrituras en Drive. Se conservaron los cambios que ya existían en `develop`.

## Verificación

| Comprobación | Resultado final |
|---|---|
| `docker compose exec -T backend python -m pytest -q` | **298 aprobadas**, 123,55 s; un aviso previo de Starlette/httpx |
| `cd frontend && npm test -- --reporter=dot` | **133 aprobadas**, 10 archivos |
| `cd frontend && npm run build` | Tipos y compilación de producción correctos |
| `cd frontend && npm run lint` | Sin errores; aviso previo de Fast Refresh en `columns.tsx` |
| `git diff --check` | Correcto |
| Revisión independiente | Hallazgos reproducidos y corregidos; última revisión de cancelación/sync: 3 regresiones aprobadas |

Las regresiones se reprodujeron antes de corregirlas: SYLT con texto entre corchetes, decodificación inválida sin perder borrador, cambios remotos durante lectura, reset sin caché previa, asociación LRC tras renombrar/mover y respuestas antiguas en vuelo después de sincronizar. Se mantienen las regresiones anteriores de búsqueda, cola, reproducción y aislamiento.

Persisten avisos previos de `flushSync` del virtualizador durante Vitest y tamaño del bundle de producción. No se incorporaron cambios de arquitectura ni dependencias para silenciarlos.

Playwright comprobó escritorio **1440×900** y móvil **390×844** con tres pistas sintéticas, WAV silencioso y API interceptada. Verificó dos líneas simultáneas, seek a **6 s** con una marca de 5,5 s y corrección de +500 ms, suspensión/reanudación del seguimiento, importación estricta sin perder borrador, UTF-16 con BOM, guardado/restauración, preferencias compartidas, audio único y ninguna resolución extra de Drive al expandir. La portada mide **320×320** y los controles quedan visibles; no hay desbordamiento horizontal móvil ni errores de ejecución.

Capturas: [reproductor expandido](qa/2026-10-17-e2/e2-desktop.png) y [drawer móvil](qa/2026-10-17-e2/e2-mobile.png).

**No se usó música real en las pruebas ni se repitió la reproducción real MP3/FLAC con Google Drive.** La integración remota se prueba con FakeDrive y audio sintético; las pruebas reales históricas de la Entrega D no se atribuyen a esta sesión.

## Validación manual

1. Con los servicios activos, abre `http://127.0.0.1:5173`. Inicia una canción y abre **Letras**.
2. Si la canción tiene letras incrustadas o un LRC autorizado de nombre coincidente, comprueba su fuente. Sin letras, el estado debe indicarlo sin inventar contenido. Prueba **Buscar de nuevo** para reconsultar la fuente.
3. Importa un TXT o pega dos líneas originales de prueba. Guarda y recarga: deben conservarse como corrección local. Comprueba que título, portada y audio siguen iguales.
4. Importa este LRC sintético:

   ```text
   [00:01.00]Primera línea de prueba
   [00:03.50]Segunda línea de prueba
   [00:03.50]Otra voz de prueba
   [00:06.00]Final de prueba
   ```

5. Comprueba que a los 3,5 s se destacan las dos líneas simultáneas; pausa, cambia velocidad y haz seek hacia delante y atrás. Las líneas deben seguir el tiempo del audio.
6. Cambia el desfase local a +500 ms: las líneas deben aparecer medio segundo después. Pulsa una línea: debe buscar su tiempo corregido, sin cambiar de canción ni reconstruir la cola.
7. Desplaza manualmente las letras y usa **Seguir canción** para recuperar el seguimiento. Ajusta fuente, tamaño y alineación; comprueba su persistencia al recargar.
8. Abre y cierra el reproductor expandido. En móvil, abre el drawer de letras. La canción y su cola deben continuar intactas.
9. Usa **Restablecer fuente original** para quitar la corrección local; debe volver a buscar la letra incrustada/LRC disponible.

## Alcance posterior

El modo cine y su visualizador real pertenecen a **E3**, que comienza después de validar E2. Las cuatro descargas de audio mencionadas en el adjunto no se ejecutan como parte de la búsqueda de letras: siguen pendientes de identificar sus cuatro IDs exactos. La reproducción real MP3/FLAC y una nueva lectura de la biblioteca de Drive se distinguirán de todas las pruebas sintéticas de esta entrega.
