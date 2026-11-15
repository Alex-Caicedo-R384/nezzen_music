# Instrucciones para agentes — Nezzen Music

Responder en español. Inspeccionar estado Git, archivos e instrucciones antes de modificar. Trabajar en develop; no realizar commits, push, merges, despliegues ni cambios remotos sin autorización explícita.

## Arquitectura
V2: frontend React + TypeScript (Vite, Tailwind CSS v4, Motion, Zustand, TanStack) y backend FastAPI + SQLite en Docker Compose, con Google Drive como fuente. La lógica de dominio vive en `backend/app/services`; las rutas de `backend/app/api` solo validan y delegan. En el frontend, por funcionalidad (`src/features/*`); un único `<audio>` (AudioEngine) y nada de lógica de reproducción en componentes visuales. El código C#/.NET de las fases 1–2 se retiró (historial de Git).

## Convenciones
TypeScript estricto y Python con tipos; camelCase en TS, snake_case en Python, PascalCase en componentes. IDs estables (IDs de Drive / UUID), fechas UTC con zona. Estilos con tokens y utilidades de Tailwind v4 (`styles/index.css`) y animaciones con la política de `lib/motion.ts` (respetar movimiento reducido; no animar filas virtualizadas). Dependencias mínimas; documentar decisiones en docs/ARCHITECTURE.md.

## Pruebas
Ejecutar `docker compose exec backend python -m pytest -q` y, en `frontend/`, `npm test`, `npm run lint` y `npm run build`. QA visual con Playwright solo con API simulada; capturas en `docs/qa/` (ignorado por Git). Probar dominio e integración con SQLite temporal. Nunca usar bibliotecas musicales reales en tests; no afirmar verificaciones no ejecutadas. Revisar cambios antes de terminar.

## Seguridad y límites
Escaneos de solo lectura sobre archivos musicales. No eliminar registros al desconectarse una unidad. No escribir etiquetas, borrar música ni sobrescribir configuración existente sin inspección y respaldo. Nunca exponer credenciales. No instalar herramientas globales ni modificar sistema sin autorización. No copiar recursos de MusicBee, sortear DRM ni prometer migración sin verificar formatos.

Sincronización con Drive: solo lectura; no interpretar enumeración parcial como ausencia, no borrar registros al desconectarse una fuente, no fusionar canciones por etiquetas y conservar los datos previos tras un error de metadatos (reintentar). No implementar DSP, IA, sincronización entre dispositivos ni carga dinámica de plugins sin aprobación. Las futuras tareas deben respetar REQUIREMENTS y ROADMAP. Usar Context7 para documentación actual necesaria, Playwright solo para UI web, Figma si hay referencias conectadas y Sentry si se investigan errores conectados.

Pruebas y cuenta real: no ejecutar pruebas que alteren la cuenta real del usuario (cola, preferencias, filtros, reproducción, enriquecimiento forzado). Usar una cuenta aislada o datos sintéticos. Si es imprescindible usar la cuenta real y el usuario lo autoriza expresamente, respaldar antes todo `user_preferences` de la cuenta con su hash, restaurarlo al terminar y verificar que la restauración sea exacta clave por clave (ver docs/REAL_VALIDATION.md).
