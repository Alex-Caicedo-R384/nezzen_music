# Roadmap

1. **Fundamentos implementados:** solución, entidades, contratos, SQLite básico, Avalonia mínima, xUnit y Docker.
2. **Escáner incremental implementado:** gestión de raíces, TagLib#, hashes streaming, comparación, movimientos conservadores, preview, revalidación, transacción/historial, progreso/cancelación y UI mínima. (código C# retirado; resultados en el historial de Git). Antes de uso amplio: validar manualmente GUI en Windows y medir bibliotecas grandes.
3. **Biblioteca/búsqueda:** normalización artista/álbum, paginación de snapshot/preview/historial, FTS5 y navegación sin perder contexto/cola; verificación profunda opcional y carga de hashes de registros legados; política por volumen y mejoras de notificación de descubrimiento.
4. **Reproducción:** evaluar motores/licencias/distribución, formatos, cola, velocidad individual/tono y controles multimedia; comprobar por plataforma.
5. **Audio avanzado:** gapless, ReplayGain, DSP/ecualizador y crossfade según capacidades y mediciones.
6. **Cinema:** layouts/perfiles versionados, renderizador/editor, letras/visualizadores y multimonitor.
7. **Integraciones:** migración documentada/verificada, eventos FileSystemWatcher, extensiones y plugins/IA solo con justificación.

GitHub Actions y empaquetado reproducible se añadirán con autorización independiente. No iniciar fase 3 automáticamente, ni commits/push sin autorización.

## V2 (React + Python): mejoras futuras registradas

- **Rendimiento de metadatos Opus** (registrado el 18-10-2026). Leer las etiquetas de un `.opus` desde Drive tarda unos 8 s (14 peticiones Range secuenciales de 64 KiB, frente a 2–4 en MP3, FLAC y M4A). Causa medida: Mutagen recorre las páginas Ogg con lecturas pequeñas que cruzan bloques no contiguos, de modo que la agrupación de bloques no se aplica. Opción a evaluar: lectura anticipada adaptativa en `RangeFile` cuando se detecten fallos secuenciales, limitada por el presupuesto por archivo. Afecta a unas 45 canciones de la biblioteca real. No es bloqueante.

## Editor individual — 21-10-2026
Implementados editor opcional, búsquedas MusicBrainz/CAA/LRCLIB/LyricsPlus,
Enhanced LRC, selección independiente, preview y confirmación, escritor MP3/FLAC,
Drive condicionado a drive.file/ETag y edición local descargable. Verificación
sintética y QA con API simulada; escritura en una cuenta real no ejecutada.
La conexión full de solo lectura no adquiere escritura de forma automática.
## Windows local — 24-10-2026

Implementado runtime React compilado + FastAPI, acceso directo pythonw, exclusión
de instancia y bandeja Abrir/Salir, configuración externa y tokens DPAPI Windows.
Docker permanece como alternativa. Ver [guía y evidencia](WINDOWS_LOCAL.md).
Pendientes: aceptación en Windows nativo (bandeja/DPAPI, medición incluyendo
navegador y audio) y validación de Drive con cuenta aislada real autorizada.
