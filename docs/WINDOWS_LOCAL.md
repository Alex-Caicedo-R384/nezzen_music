> Actualización de validación nativa (24-10-2026): instalado y abierto en Windows
> desde E:\NezzenMusic, con Docker apagado. Las 14 pruebas locales pasan, incluidos
> DPAPI y DACL. Backend, SQLite y configuración OAuth verificados; sin escaneo activo.
> Medición nativa sintética (árbol completo de Python, sin navegador): arranque
> 1,649 s; RSS 104,82 MiB; CPU 0,153 % de un núcleo durante 10 s; cierre 0,456 s.
> La reproducción desde una cuenta Drive real no se probó automáticamente.
> Las referencias a validación Windows pendiente más abajo describen el estado
> de la primera implementación; siguen pendientes la interacción visual nativa
> de bandeja y reproducción real.

# Nezzen Music en Windows sin Docker ni WSL

Modo de producción local: un proceso Python (`pythonw.exe`) sirve React compilado
y FastAPI en **http://127.0.0.1:8765**. El acceso directo abre el navegador
predeterminado. La bandeja ofrece **Abrir** y **Salir**. Cerrar la pestaña deja
el backend disponible; **Salir** cierra el backend y libera el puerto.
Un segundo acceso directo abre la instancia existente, sin otra base ni servidor.

No incluye Chromium, Electron, Node en ejecución, recarga automática, servicios
Windows ni tareas de inicio de sesión. No hace escaneos completos al arrancar.
La música sigue en Drive; reproducción y escaneo son de lectura. El editor
individual conserva preview, permisos y confirmación explícita por canción.

## Instalación

1. En Windows, coloca el proyecto en una carpeta estable, por ejemplo
   `C:\Apps\NezzenMusic` (no una ruta WSL ni un recurso compartido).
2. Instala Python **3.13 x64** disponible como `python.exe` o mediante el lanzador `py`, y Node.js
   **22.12 o posterior compatible con Vite 8**, solo para compilar React.
   El instalador no instala herramientas globales ni necesita administrador.
3. Si vienes de Docker, realiza primero la copia de datos descrita abajo.
4. Desde PowerShell, en la carpeta del proyecto:

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\desktop\windows\install.ps1
   ```

   La política se aplica solo a ese proceso. El script crea un entorno Python
   privado en `%LOCALAPPDATA%\NezzenMusicRuntime`, instala dependencias, ejecuta
   `npm ci` y `npm run build`, y crea **Nezzen Music.lnk** en el escritorio.
   La primera instalación necesita Internet. El código debe permanecer en esa
   ubicación; si lo mueves, vuelve a ejecutar el instalador. No es un EXE autónomo.
5. Configura OAuth y abre el acceso directo. No debe aparecer una consola.

Actualización: salir desde la bandeja, respaldar los datos, actualizar el código
y repetir el instalador. Se rechaza una actualización con la instancia activa.
No se sobrescribe `settings.env` existente. No hay actualizador automático.

## Datos, configuración y OAuth

Todo el estado del modo local está en `%LOCALAPPDATA%\NezzenMusicV2`:

| Archivo/directorio | Contenido |
| --- | --- |
| `nezzen_v2.db` y posibles `-wal`/`-shm` | Catálogo, cuentas, preferencias, cola y sesiones |
| `cache` | Portadas y, en `cache\heads`, el primer MiB de las canciones ya escuchadas (hasta 2 GB; se puede borrar; `NEZZEN_AUDIO_HEAD_DISK_CACHE_MB=0` lo desactiva) |
| `settings.env` | Configuración privada del backend |
| `secrets\accounts\*.json` | Tokens por cuenta, cifrados con DPAPI en Windows al guardarse/leerse |
| `oauth-community.json` | Perfil comunitario, si ya disponías de él |
| `instance.lock` | Bloqueo del sistema; no borrarlo para forzar otra instancia |

El instalador restringe la carpeta al usuario actual y SYSTEM. DPAPI vincula los
tokens al perfil de Windows; copiar los archivos cifrados a otro usuario/equipo
no garantiza poder descifrarlos. No guardar este directorio en el repositorio ni
en una carpeta pública. En Linux/Docker se mantienen archivos privados `0600`.
Los tokens no se sirven como estáticos, no aparecen en React ni se escriben en
logs de acceso. `settings.env` no se publica. El frontend solo puede servirse
desde `frontend/dist`, independientemente de variables heredadas del entorno.

En `settings.env`, conserva los valores OAuth de tu instalación anterior:

```dotenv
NEZZEN_GOOGLE_CLIENT_ID=tu-cliente.apps.googleusercontent.com
NEZZEN_GOOGLE_CLIENT_SECRET=tu-secreto-si-corresponde
NEZZEN_GOOGLE_CLIENT_TYPE=web
NEZZEN_GOOGLE_ACCESS_MODE=full
NEZZEN_ENRICH_AUTO=true
```

También se admiten `NEZZEN_GOOGLE_PICKER_API_KEY` y
`NEZZEN_GOOGLE_PROJECT_NUMBER` si usas Picker. No copies valores de rutas Docker
(`/data`, `/secrets`), host, puerto u origen. El lanzador fija loopback, puerto,
origen, callback y rutas privadas. Las variables de entorno OAuth tienen
precedencia sobre el archivo. No lee el `.env` del repositorio.

Para cliente web, añade en Google Cloud el redirect autorizado exacto
`http://127.0.0.1:8765/api/auth/google/callback`. Para Picker, revisa también el
origen y las restricciones de la API key (`http://127.0.0.1:8765`). Para un
cliente de escritorio se conserva PKCE y callback loopback. El mismo client ID
y perfil son necesarios para reutilizar refresh tokens; no sustituir el cliente
silenciosamente. Esos ajustes remotos son manuales; esta implementación no cambia
tu proyecto de Google. Consulta también [OAuth](DEVELOPER_OAUTH.md).

Las cookies suelen sobrevivir al cambio de puerto porque se asocian al host;
no se garantiza conservar la sesión entre navegadores/perfiles. Si debes volver
a iniciar sesión, el catálogo y las preferencias permanecen en SQLite.

Desde el 15-11-2026 el modo local lee metadatos y portadas automáticamente
(`NEZZEN_ENRICH_AUTO=true` por defecto): lo que ves, lo que suena y lo recién
sincronizado llegan con sus etiquetas sin pulsar nada, solo con lecturas parciales.
El límite de transferencia por sesión se aplica únicamente al relleno en segundo
plano de canciones antiguas. Las instalaciones anteriores conservan la línea
`NEZZEN_ENRICH_AUTO=false` que escribió el instalador: cámbiala a `true` y reinicia.
Para volver al modo solo manual, pon `false`. No se inicia una sincronización
completa de Drive por abrir la aplicación.

## Conservar una instalación Docker

No uses una copia de SQLite tomada mientras el origen está escribiendo. No
compartas la misma base entre Docker y Windows. No uses `docker compose down -v`.

1. Detén ambos servicios de Compose y confirma que no queda un escaneo activo.
   Conserva los volúmenes originales como respaldo. Puedes exportar desde el
   contenedor detenido, sin volver a iniciar el backend:

   ```bash
   docker compose stop
   export_dir="$HOME/nezzen-export-$(date +%Y%m%d-%H%M%S)"
   mkdir -m 700 "$export_dir"
   mkdir "$export_dir/data" "$export_dir/secrets"
   container_id=$(docker compose ps -aq backend)
   docker cp "$container_id:/data/." "$export_dir/data/"
   docker cp "$container_id:/secrets/." "$export_dir/secrets/"
   ```

   Guarda esa exportación fuera del repositorio y con acceso restringido: contiene
   credenciales. Los comandos son una guía; no se ejecutaron sobre tu cuenta.
2. Con Nezzen Windows cerrado y **antes de la primera instalación**, copia el
   contenido de `data` a `%LOCALAPPDATA%\NezzenMusicV2` y el contenido de `secrets`
   a `%LOCALAPPDATA%\NezzenMusicV2\secrets`. Incluye SQLite y sus sidecars si existen,
   sin renombrarlos; no mezcles dos catálogos. Si el destino ya contiene datos,
   haz un respaldo completo y elige una copia completa como origen.
3. Copia manualmente únicamente las opciones OAuth/configuración que necesites
   a `settings.env`; si usabas perfil comunitario, copia también su JSON. No
   elimines ni sobrescribas la configuración original. Ejecuta el instalador
   para aplicar permisos, dependencias y compilación.
4. Abre la aplicación y compara cuentas, número de canciones, carpetas y
   preferencias. No pulses sincronización completa para «recuperar» datos que
   faltan: revisa primero la copia y la cuenta seleccionada. Los JSON de tokens
   importados se convierten atómicamente a DPAPI al leerse/guardarse, sin cambiar
   sus valores. Conserva la copia de origen protegida hasta verificar la migración.

Docker permanece intacto como alternativa (`docker compose up --build`). Debe
estar detenido al usar el modo Windows porque ambos emplean el puerto 8765.
No se han realizado migraciones sobre tu biblioteca real.

## Validación y medidas

Resultado de desarrollo del 24-10-2026, **Linux/WSL, Python 3.14.4**, SQLite vacío
sintético, frontend compilado, sin navegador/bandeja en la medición:

| Medida real | Resultado |
| --- | ---: |
| Proceso nuevo → backend listo (incluye importaciones/migraciones) | 0,549 s |
| RAM RSS media/máxima, reposo 15 s | 112,86 MiB |
| CPU reposo, porcentaje de un núcleo | 0,133 % |
| Hilos en reposo | 3 |
| Cierre completo del proceso | 0,373 s |
| Puerto cerrado después de salir | Sí |

Una muestra no es un presupuesto garantizado. No mide un catálogo grande,
antivirus, OAuth remoto, reproducción real, navegador ni bandeja. **El consumo
total y arranque nativo Windows están pendientes de medición en Windows**.
Resultado original en [JSON](benchmarks/2026-10-24-local-linux.json).

Reproducir el benchmark aislado (psutil es solo una dependencia de medición):

```powershell
$python = "$env:LOCALAPPDATA\NezzenMusicRuntime\Scripts\python.exe"
& $python -m pip install psutil
& $python .\desktop\windows\benchmark.py --seconds 30
```

Para medir la app nativa en reposo y durante reproducción, identifica su
`pythonw.exe` y los procesos del navegador en Administrador de tareas. Ejecuta
por separado en cada escenario (usa IDs reales, no los de este ejemplo):

```powershell
.\desktop\windows\measure.ps1 -NezzenProcessId 1234 -BrowserProcessIds 5678,5679 -Seconds 30
```

El medidor es de solo lectura. Incluye todos los procesos del navegador que
correspondan; su consumo compartido con otras pestañas debe reportarse aparte.
No se suman working sets como si fueran memoria privada sin páginas compartidas.

Verificaciones realizadas: servidor HTTP real, exclusión de instancia, puerto
ocupado sin mutar DB, frontend ausente, cierre/liberación del puerto, bandeja
simulada Abrir/Salir, roundtrip y conversión de tokens con frontera DPAPI simulada,
regresiones de OAuth/renovación/Drive/Range/editor. Playwright reprodujo WAV
sintético de 30 s desde Drive simulado, pausó, reanudó y avanzó a ~5 s; un solo
elemento `<audio>`, `readyState=4`. Captura local en
`docs/qa/windows-local-playback.png` (ignorada por Git).

El servidor QA reproducible usa exclusivamente SQLite temporal y Drive simulado:
desde `backend`, con dependencias de tests, `python -m tests.manual_local_qa`;
abrir `http://127.0.0.1:18765/qa-login`. No desplegar ese servidor de pruebas.

Antes de considerar validada la distribución Windows:

- Ejecutar tests locales (`python -m pytest tests/test_local_runtime.py
  tests/test_private_tokens.py tests/test_windows_acl.py -q`), incluyendo DPAPI y DACL nativos.
- Abrir desde acceso directo: sin consola, una bandeja, URL loopback. Abrirlo
  otra vez durante y después del arranque: un único backend.
- Abrir desde bandeja y salir en reposo/durante reproducción: desaparece
  `pythonw.exe`, el puerto deja de escuchar y se puede reiniciar.
- Con una cuenta de prueba aislada, validar OAuth, renovación, listado de Drive,
  Range/seek y formatos que soporte el navegador Windows. No se promete un códec
  que el navegador no soporte. La prueba sintética no valida audio del dispositivo.
- Confirmar catálogo/preferencias tras reinicio, sin escaneo completo automático;
  comprobar edición solo individual y confirmada. Medir tiempos y consumo real.

No se validaron bandeja/DPAPI nativos ni cuenta Drive real desde este entorno.
Para cualquier prueba que modifique una cuenta real se requiere autorización
expresa y el procedimiento de [REAL_VALIDATION.md](REAL_VALIDATION.md).

Verificación de desarrollo: `python -m pytest -q` ejecutado en un entorno temporal
con las dependencias de `requirements-dev.txt`; `npm test`, `npm run lint` y
`npm run build` ejecutados en `frontend`. El comando Compose solicitado por el
proyecto no ejecutó pruebas: el binario Docker disponible aquí es un archivo
vacío. La suite se ejecutó directamente en Python, sin volúmenes ni cuenta real.
Lint conserva tres advertencias previas (GroupView, columns, LyricsEditor); el
build advierte sobre el chunk principal de ~925 kB. No se modificó la interfaz
para ocultar estas advertencias.

Referencias de implementación: [ciclo de vida Uvicorn](https://github.com/kludex/uvicorn/blob/main/uvicorn/server.py),
[pystray](https://pystray.readthedocs.io/en/latest/usage.html) y
[DPAPI por usuario](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata).

## Problemas y desinstalación

Si aparece un error al abrir: cerrar Docker u otro proceso que use 8765, comprobar
`frontend/dist/index.html`, la instalación Python y la sintaxis de `settings.env`.
No se abre el navegador hacia un servicio ajeno cuando el puerto está ocupado.
Un fallo no borra ni recrea la base. El cierre intenta liberar recursos y, si
algún lector queda bloqueado, termina el propio proceso como máximo 25 s después
de comenzar el cierre; en ese caso SQLite recupera su WAL al volver a abrir.

Para desinstalar, salir desde bandeja y eliminar el acceso directo y el entorno
`NezzenMusicRuntime`. Los datos/configuración quedan en `NezzenMusicV2`; no se
eliminan automáticamente. Guardarlos permite reinstalar con el mismo perfil.

## Letras dentro de la canción

En el panel de letras o en modo cine, importa, corrige o elige una letra y pulsa
**Revisar letra para Drive**; solo **Confirmar y guardar en Drive** modifica esa
canción. Requiere permiso de escritura de Drive. No hay escritura masiva ni
conversión automática. Se admiten MP3, FLAC, M4A/MP4, OGG, OPUS, WAV y WMA;
AAC crudo no admite esta edición segura. En los nuevos formatos se editan solo
las letras, conservando las demás etiquetas y el audio.

Las letras consultadas se mantienen en una caché de memoria limitada a 64 canciones,
sin nuevas copias persistentes en SQLite. La edición usa un archivo temporal que
se elimina al terminar. Las antiguas letras locales no se borran masivamente;
una edición confirmada elimina la copia anterior de esa canción. Catálogo,
credenciales y preferencias continúan almacenándose como antes.

En modo cine, **Solo letras** amplía el espacio de lectura. Al desplazarte
manualmente, **Volver a la letra actual** recupera el seguimiento.
