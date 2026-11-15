# Editor individual de canciones

Especificación: petición del usuario del 21-10-2026. Trabajo en develop, sin commits.
Arquitectura: servicios editor separados de reproducción y escaneo; rutas autenticadas
con CSRF existente. Mutagen y httpx existentes. UI con Dialog y tokens existentes.

- [x] Pruebas sintéticas de escritura selectiva MP3/FLAC y preservación de audio/etiquetas.
- [x] Búsqueda explícita MusicBrainz, Cover Art Archive y letras; límites de respuesta.
- [x] Preview opaco de un solo uso ligado a cuenta, canción, cambios y revisión; confirmación y caducidad.
- [x] Escritura Drive sobre mismo ID con permiso drive.file, temporal en disco y límite global.
- [x] Archivos locales mediante selección explícita y devolución del archivo editado.
- [x] Editor por canción, selección independiente, vista previa y confirmación.
- [x] Polvo lento ascendente, sin aceleración acumulativa ni impulsos radiales.
- [x] Pruebas enfocadas, lint/build y revisión de diff; sin cuenta ni música reales.

Revisión: cambios concurrentes, sesión ajena, payload no seleccionado, fallos de red,
formato no soportado. Los proveedores no garantizan letras por palabra; distinguir
LRC por línea de Enhanced LRC. WordByWord solo referencia: no se ha identificado
licencia de reutilización. No copiar código. No cambiar permisos OAuth existentes.
