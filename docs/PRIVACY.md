# Política de privacidad de Nezzen Music

*Borrador fiel a la arquitectura actual (versión 0.3.0). Antes de publicar el modo Community, el mantenedor debe revisarlo, completar los datos de contacto y alojarlo en el dominio verificado del proyecto.*

## Qué es Nezzen Music

Nezzen Music es un reproductor de música de código abierto que **se ejecuta en tu propio equipo** (Docker) y se usa desde tu navegador en `http://127.0.0.1`. Por defecto no es accesible desde otros equipos.

## Con quién se comunica

- **Google**, directamente desde tu equipo, para:
  - iniciar sesión y autorizar el acceso (OAuth 2.0);
  - leer la identidad básica de tu cuenta (correo, nombre e identificador de Drive), para separar las bibliotecas de distintas cuentas;
  - listar los archivos y carpetas de Google Drive que elijas y leer su contenido (metadatos y reproducción).
- **Nadie más.** Nezzen **no tiene servidores propios**: tus archivos, tu biblioteca y tus tokens de acceso **no se envían a servicios de los autores de Nezzen** ni a terceros. Nezzen no incluye analítica, publicidad ni telemetría.

Google trata las peticiones a su API según su propia [política de privacidad](https://policies.google.com/privacy).

## Qué datos se guardan y dónde

Todo se guarda **en tu equipo**, en volúmenes de Docker:

| Dato | Ubicación | Protección |
|---|---|---|
| Biblioteca: nombres, rutas de presentación, tamaños, fechas, sumas de verificación e identificadores de Drive; carpetas elegidas; historial de sincronización; preferencias | SQLite (`nezzen_data`) | Separada por cuenta |
| Tokens OAuth (acceso y renovación) | Un archivo por cuenta (`nezzen_secrets`) | Permisos `0600`; nunca en SQLite, en el navegador ni en los logs |
| Sesión del navegador | Cookie HttpOnly; en SQLite solo su huella SHA-256 | Caduca a los 30 días o al cerrar sesión |
| Metadatos y portadas (próximas versiones) | Caché local (`nezzen_data`) | — |

Nezzen **solo pide acceso de lectura**. Nunca modifica, mueve, comparte ni borra archivos de tu Google Drive.

## Permisos que solicita

- `drive.file` (modo «solo lo que elijas»): acceso únicamente a los archivos y carpetas que selecciones con el selector de Google.
- o bien `drive.readonly` (modo «biblioteca completa», según la configuración): lectura de tus archivos de Drive, para recorrer las carpetas que elijas y detectar canciones nuevas.

El uso que hace Nezzen de la información recibida de las APIs de Google se ajusta a la [Política de datos de usuario de los servicios de las APIs de Google](https://developers.google.com/terms/api-services-user-data-policy), incluidos los requisitos de uso limitado.

## Tus controles

- **Cerrar sesión:** menú de cuenta → *Cerrar sesión*. Se borra la sesión de ese navegador.
- **Revocar el acceso:** menú de cuenta → *Desconectar y revocar acceso*. Nezzen revoca el token en Google y lo borra del equipo. También puedes hacerlo en [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
- **Borrar los datos locales:** menú de cuenta → *Eliminar datos locales…*. Borra la biblioteca, las carpetas, las preferencias, las sesiones y los tokens de esa cuenta, y revoca el acceso. No borra nada de Google Drive.
- **Borrar todo Nezzen:** `docker compose down -v` elimina todos los volúmenes (las bibliotecas y los tokens de todas las cuentas). Es irreversible.

## Contacto

*(El mantenedor debe completar este apartado: correo y repositorio del proyecto.)*
