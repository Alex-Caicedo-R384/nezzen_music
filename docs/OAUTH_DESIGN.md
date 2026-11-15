# Nezzen Music — Diseño de autenticación con Google para una app de código abierto

Estado: **implementado y probado contra Google simulado**. **No validado con Google real**: falta que el mantenedor registre el cliente OAuth y que la verificación de Google se resuelva. Ninguna afirmación de este documento debe leerse como una garantía de que Google aprobará la app.

Documentación oficial consultada el 15/10/2026:

- [OAuth 2.0 para apps instaladas (iOS y escritorio)](https://developers.google.com/identity/protocols/oauth2/native-app)
- [Guía de migración del flujo de loopback](https://developers.google.com/identity/protocols/oauth2/resources/loopback-migration)
- [Elegir scopes de la Drive API](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
- [Google Picker en apps de escritorio y móviles](https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker)
- [Verificación de scopes restringidos](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
- [Política de datos de usuario de las APIs de Google](https://developers.google.com/terms/api-services-user-data-policy)

## 1. Requisito

Cualquier persona instala Nezzen (Docker, local), abre `http://127.0.0.1:5173`, pulsa **«Continuar con Google»** y usa su música, **sin crear un proyecto en Google Cloud** y **sin un servidor central de Nezzen**.

## 2. Comparación de modelos OAuth

| | A. Cliente público «App de escritorio» + PKCE + loopback | B. Cliente «Aplicación web» | C. BYO (credenciales propias) |
|---|---|---|---|
| ¿Encaja con Nezzen? | **Sí.** Nezzen es software instalado en el equipo del usuario que abre el navegador del sistema y recibe la redirección en `127.0.0.1`. Es el escenario para el que Google documenta este flujo. | Solo si el secreto queda en un servidor confidencial. | Sí (ya funciona) |
| Secreto | Google: las apps instaladas *«no pueden guardar secretos»*. `client_secret` es opcional; si Google emite uno, **no es confidencial**. | **Confidencial.** No puede ir en GitHub, imágenes Docker, frontend ni variables publicadas. | Del propio usuario, en su `.env` |
| PKCE | Recomendado por Google; Nezzen lo usa siempre (S256) | Admitido; Nezzen lo usa | Sí |
| Redirección | `http://127.0.0.1:<cualquier puerto>`. Google sigue admitiendo loopback para clientes de escritorio (lo ha retirado para Android, iOS y Chrome) | URI exacta registrada | Según el tipo |
| Infraestructura central | **Ninguna** | **Haría falta un servicio de Nezzen** que guarde el secreto y canjee los códigos. Ese servicio vería los tokens de todos los usuarios, contradice «sin backend central» y obligaría a una evaluación de seguridad (CASA) si maneja datos de scopes restringidos. | Ninguna |
| Riesgos | • El ID de cliente es público: otra app podría suplantarlo, aunque PKCE y loopback impiden robar códigos de otros usuarios. • Las cuotas de la API son compartidas por todas las instalaciones. • Si Google considerara que un uso web «real» con este cliente es un uso indebido del tipo, podría suspenderlo. Mitigación: Nezzen nunca se aloja públicamente; solo escucha en loopback. | Coste operativo, punto único de fallo y responsabilidad legal sobre los tokens | Fricción: cada usuario configura Google Cloud |
| Verificación de Google | La misma que cualquier app según los scopes (ver §3) | Igual, más el servidor | Uso personal: se acoge a la excepción de verificación |

**Recomendación: A para el modo Community y C para el modo Developer.** B se descarta: exigiría un servicio central confidencial, que no se ha autorizado y que no aporta nada para una app local.

Puntos de A que el mantenedor debe **confirmar con un cliente real** antes de publicar:

1. Si el cliente de escritorio acepta `http://127.0.0.1:5173/api/auth/google/callback` con ruta (los ejemplos oficiales no usan ruta). Si no lo acepta, Nezzen ya soporta redirigir a la raíz (`NEZZEN_OAUTH_REDIRECT_URI=http://127.0.0.1:5173/`): React reenvía `code`/`state` a `POST /api/auth/google/complete` (nunca tokens; el canje sigue protegido por PKCE y la cookie de state).
2. Si el canje funciona sin `client_secret` o exige el secreto no confidencial que emite la consola. El archivo comunitario admite ambos casos.

## 3. Permisos de Drive: `drive.file` + Picker frente a `drive.readonly`

| Necesidad | `drive.file` + Google Picker | `drive.readonly` |
|---|---|---|
| Clasificación | **No sensible**: verificación simplificada | **Restringido**: verificación completa; CASA si los datos «se almacenan o transmiten en servidores» |
| El usuario elige qué compartir | **Sí**, archivo a archivo o por carpeta (`allow_folder_selection=true`) | No; acceso a todo el Drive (Nezzen limita después a las carpetas elegidas) |
| Elegir carpetas existentes | Sí, con el Picker | Sí, con el explorador de Nezzen |
| Enumerar y recorrer subcarpetas | **No confirmado.** La documentación describe acceso por archivo y no dice que elegir una carpeta autorice a sus descendientes. | Sí |
| Leer contenido (MP3/FLAC) y streaming | Sí, para los archivos autorizados | Sí |
| Detectar archivos añadidos después | **Probablemente no**: los archivos nuevos no están autorizados | Sí (Changes API) |
| Sincronización incremental | Solo de los archivos autorizados | Completa |
| Picker en Nezzen | Picker para apps instaladas (`trigger_onepick`, `prompt=consent`). Solo admite `drive.file` y **no se puede combinar con otros scopes**, ni siquiera `openid`. Nezzen usa `include_granted_scopes=false`. **Requisitos:** habilitar la **Google Picker API**; la función está en **beta** | — |

Conclusiones:

- **No se puede asumir** que elegir una carpeta con `drive.file` autorice todo su contenido. Nezzen lo trata de forma segura: si una subcarpeta no es accesible, la sincronización queda `partial` y no marca nada como eliminado. La primera prueba con credenciales reales debe ser: elegir una carpeta con el Picker → `files.list` de sus hijos → comprobar qué devuelve Google.
- Si se confirma que solo se autorizan los elementos elegidos uno a uno, `drive.file` sirve para colecciones pequeñas elegidas a mano, pero no como biblioteca completa que «se mantiene sola». En ese caso, la experiencia de biblioteca completa **justifica `drive.readonly`**, el mínimo que permite listar carpetas existentes, detectar novedades y leer el audio, sin escritura ni borrado.
- `drive.metadata.readonly` no sirve: no permite leer contenido, así que no habría metadatos (Entrega C) ni streaming (Entrega D).
- Riesgo específico de `drive.readonly`: Google limita los scopes restringidos de Drive a categorías concretas (backup y sincronización, productividad y educación, reportes y seguridad). **No está garantizado** que un reproductor de música se acepte en ellas. Lo decide Google en la revisión.

Por eso Nezzen implementa **ambos modos** (`access_mode = picker | full`) sobre la misma lógica de biblioteca. El cliente comunitario se distribuye por defecto con `picker` (verificación más alcanzable) y puede pasar a `full` si Google aprueba el scope restringido.

### Revisión del flujo actual frente a la documentación (15/10/2026)

- **Cliente de escritorio y loopback:** compatible. PKCE S256, `state`, `access_type=offline`, redirección `http://127.0.0.1:<puerto>`. Bloqueo potencial: que Google no acepte una **ruta** en la redirección del cliente de escritorio. Mitigación ya implementada: `NEZZEN_OAUTH_REDIRECT_URI=http://127.0.0.1:5173/` con reenvío desde React. Desde esta revisión, `compose.yaml` permite sobrescribirla en `.env`.
- **Picker:** requiere la Google Picker API y está en beta. Riesgos: cambios de comportamiento en la beta, el alcance real sobre los descendientes de una carpeta (sin documentar) y su disponibilidad con clientes web (la guía habla de apps instaladas; Nezzen recomienda el cliente de escritorio para el modo `picker`).
- **Community:** sin bloqueos de código. Pendiente de la intervención humana descrita en §4.
- **Developer:** sin bloqueos conocidos. Pendiente de la validación real ([REAL_VALIDATION.md](REAL_VALIDATION.md)).

## 4. Modalidades de distribución

### Community (objetivo, **pendiente**)

El usuario clona o descarga, ejecuta `docker compose up`, abre `localhost` y pulsa «Continuar con Google». No configura nada.

El mantenedor, **una sola vez**:

1. Crea el proyecto en Google Cloud con una cuenta del proyecto y habilita la **Google Drive API**.
2. Configura **Branding**: nombre «Nezzen Music», logotipo, correo de soporte, **página de inicio pública** y **política de privacidad en el mismo dominio** (puede partir de `docs/PRIVACY.md`). Verifica el dominio en Google Search Console.
3. Configura **Audience**: Externo. Durante las pruebas, en estado Testing con usuarios de prueba (máx. 100; los refresh tokens caducan a los 7 días).
4. En **Data access** añade `drive.file` (y `drive.readonly` solo si se opta por el modo `full`).
5. Crea un cliente de tipo **App de escritorio** (Desktop app).
6. Prueba con cuentas reales: inicio de sesión, Picker, alcance de las carpetas (§3), refresh, revocación y redirección con ruta o a la raíz.
7. Solicita la verificación: vídeo de demostración (flujo de consentimiento en inglés, ID de cliente visible y uso de cada scope), justificación de los scopes y, para `drive.readonly`, la revisión de scope restringido y una posible evaluación CASA anual. Consultar a Google si la arquitectura sin servidores (los datos solo se guardan en el equipo del usuario) queda fuera de la evaluación, porque la documentación no lo aclara.
8. Publica `oauth-community.json` (`client_id`, secreto no confidencial si lo hay, `access_mode`, `verified`, `privacy_url`) **en el artefacto de la release**, no en Git. Nezzen lo detecta en `backend/config/oauth-community.json` y muestra «Continuar con Google» como opción principal.

Qué puede impedir una distribución pública inmediata:

- Sin verificación, la app está limitada a 100 usuarios y muestra la pantalla «Google no ha verificado esta app».
- En estado Testing, solo los usuarios de prueba pueden entrar y deben reautorizar cada 7 días.
- Los scopes restringidos pueden rechazarse por la categoría de uso o exigir CASA anual, con su coste.
- Las cuotas de la Drive API se comparten entre todas las instalaciones del proyecto.
- Google puede tardar semanas en revisar la app y pedir cambios.

Mientras tanto, **la interfaz muestra Community como pendiente** y el botón queda deshabilitado si tampoco hay credenciales Developer. Nunca se simula un inicio de sesión.

### Developer (disponible)

Credenciales propias en `.env`: cliente web (con secreto) o de escritorio, modo `full` o `picker`. Se acoge a la excepción de verificación por uso personal. Guía: [DEVELOPER_OAUTH.md](DEVELOPER_OAUTH.md).

## 5. Cuentas, sesiones y aislamiento

- **Identidad:** el `permissionId` de Drive, obtenido de `about.get` con el token recién emitido. Funciona con `drive.file` (que no admite `openid`) y nunca se acepta un ID enviado por React.
- **Tablas:**
  - `accounts`: perfil de cliente, modo de acceso, scope concedido y token de la Changes API.
  - `auth_sessions`: solo el **SHA-256** de la cookie.
  - `user_preferences`.
  - `account_id` en `music_folders`, `tracks`, `scans` y `drive_folder_nodes`, con restricciones únicas por cuenta.
- **Tokens:** un archivo por cuenta, `<secrets>/accounts/<uuid>.json`, con permisos `0600` y escritura atómica. El UUID lo genera el backend y se valida para impedir rutas maliciosas.
- **Sesión:** cookie `nezzen_session` HttpOnly, SameSite=Lax, 30 días. No es `Secure` porque el transporte es HTTP en loopback. Nada se guarda en `localStorage`, salvo el tema visual.
- **Aislamiento:** toda consulta y escritura se filtra por la cuenta de la sesión. Los recursos de otra cuenta responden 404, sin revelar que existen. Los trabajos de sincronización solo son visibles para su cuenta y el cliente de Drive usa siempre el token de esa cuenta.
- **Escenarios:**
  - Un usuario: una cuenta.
  - Varias cuentas en una instalación: cada navegador o sesión tiene su cookie, «Cambiar de cuenta» fuerza `select_account` y la misma cuenta de Google reutiliza su biblioteca.
  - **Acceso remoto: deshabilitado.** Los puertos solo se publican en `127.0.0.1` y `TrustedHostMiddleware` solo acepta `127.0.0.1`, `localhost` y `backend`.
- **CSRF:** como otra app en `127.0.0.1:<otro puerto>` pertenece al mismo *site*, SameSite no basta. Las peticiones que modifican estado exigen la cabecera `X-Nezzen-CSRF: 1`, y el `Origin`, si está presente, debe ser local.
- **Flujo OAuth:** `state` de un solo uso atado a una cookie, PKCE S256 y verificación del scope concedido. En modo Picker se exige que la cuenta que responde sea la de la sesión.
- **Actualización desde la Entrega B:** los datos sin cuenta quedan invisibles. Solo se asignan a la primera cuenta cuyo correo coincide con el del token heredado; ese token se elimina siempre.
