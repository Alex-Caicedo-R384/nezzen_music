# Modo Windows local

**Objetivo:** ejecutar React compilado + FastAPI desde un acceso directo, sin Docker/WSL.
**Arquitectura:** Python por usuario, entorno virtual privado, pythonw y pystray;
un servidor Uvicorn sin recarga ni multiproceso. Navegador predeterminado para
reutilizar su motor y soporte OAuth. Puerto fijo 8765 y solo 127.0.0.1.
**Alcance autorizado:** implementación y pruebas locales; sin commits ni cambios
en cuentas reales. Conservar cambios existentes en develop.

## Tareas
- [x] Configuración de producción local y pruebas: origen único, rutas persistentes,
  frontend obligatorio, configuración externa y sin escaneo al iniciar.
- [x] Tokens DPAPI en Windows, escritura atómica y migración compatible del JSON
  existente; tests de persistencia y ausencia de secretos en HTTP.
- [x] Lanzador: exclusión por archivo bloqueado, socket reservado antes de migrar,
  apertura tras readiness, bandeja Abrir/Salir, cierre acotado del proceso.
- [x] Instalación PowerShell por usuario, acceso directo pythonw; conservar Docker.
- [x] Pruebas completas, benchmark sintético de arranque/reposo/cierre y guía de
  migración/instalación/validación Windows y Drive.

## Casos de revisión
Puerto ocupado por otra aplicación; doble clic durante arranque; fallo de
migración o frontend ausente; cierre con streaming activo; tokens importados y
configuración previa; ninguna biblioteca/cuenta real durante pruebas.

## Decisiones
No se empaqueta Chromium ni se ejecutan watchers. No se copia automáticamente una
base Docker activa. La migración se hace con origen detenido y copia íntegra de
SQLite, secretos y configuración; los originales se conservan. Las preferencias
se preservan; el modo local desactiva por defecto el enriquecimiento automático
(puede habilitarse en su configuración). Las acciones manuales siguen disponibles.
Windows nativo y Drive real requieren verificación en ese entorno, sin inventar
mediciones a partir de Linux.

## Evidencia y pendientes

Implementación revisada por un agente independiente. Se corrigieron permisos de
archivos importados mediante DACL explícita usuario/SYSTEM; prueba nativa añadida.
Arranque, cierre incluso con streaming activo, instancia única y servidor estático
verificados con datos sintéticos. Frontend: 319 tests, build correcto y lint sin
errores (3 advertencias previas). Benchmark y resultados en WINDOWS_LOCAL.md.

- [ ] Aceptación Windows nativa: instalador/bandeja, DPAPI y DACL, consumo total.
- [ ] Drive real con cuenta de prueba aislada autorizada.

No se hicieron commits, cambios remotos ni pruebas sobre la biblioteca real.
