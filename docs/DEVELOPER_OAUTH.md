# Modo Developer: tus propias credenciales OAuth

> Guía de validación paso a paso con tu cuenta: **[REAL_VALIDATION.md](REAL_VALIDATION.md)**. Configuración recomendada para empezar: cliente de escritorio, modo `picker` y redirección a la raíz.

Para desarrollar, probar o usar Nezzen sin esperar al cliente comunitario. Para uso personal (tú y pocas personas más), Google no exige verificación.

## 1. Google Cloud Console

1. Crea o selecciona un proyecto en <https://console.cloud.google.com/> y habilita la **Google Drive API** (*APIs y servicios → Biblioteca*). Para el modo `picker`, habilita también la **Google Picker API**; el Picker para apps instaladas está en beta.
2. En **Google Auth Platform**:
   - *Branding*: nombre y correo de soporte.
   - *Audience*: **Externo** y estado **Testing**. Añade tu cuenta en **Test users**.
   - *Data access*: añade `drive.readonly` (modo `full`) o `drive.file` (modo `picker`).
3. En *Clients → Create client*, elige uno de estos tipos:
   - **Aplicación web** (opción predeterminada de Nezzen). URI de redirección autorizada: `http://127.0.0.1:5173/api/auth/google/callback`. Requiere el secreto.
   - **App de escritorio** (cliente público, el mismo modelo que Community). No se registran URIs: Google admite loopback `127.0.0.1` en cualquier puerto.

## 2. `.env` (no versionado)

```sh
cp .env.example .env
```

```
NEZZEN_GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com
NEZZEN_GOOGLE_CLIENT_SECRET=xxxx          # obligatorio para el tipo web
NEZZEN_GOOGLE_CLIENT_TYPE=web             # o desktop
NEZZEN_GOOGLE_ACCESS_MODE=full            # o picker (drive.file + Google Picker)
NEZZEN_GOOGLE_PICKER_API_KEY=xxxx         # clave de navegador restringida
NEZZEN_GOOGLE_PROJECT_NUMBER=123456789    # mismo proyecto que el cliente OAuth
NEZZEN_OAUTH_REDIRECT_URI=http://127.0.0.1:5173/api/auth/google/callback
```

Para el editor web, habilita también Google Picker API y registra esa URI exacta en el cliente OAuth Web. Restringe la clave de navegador a las APIs necesarias y los orígenes permitidos. El inicio normal usa `drive.readonly`; `mode=edit` solicita `drive.file` y Picker autoriza la canción seleccionada. `setOrigin` utiliza el origen actual del navegador. Si cambias el cliente OAuth, vuelve a conectar Google desde la aplicación.

Después, ejecuta `docker compose up -d` y abre <http://127.0.0.1:5173>. Aparecerá **Continuar con Google** (modo Developer).

Si un cliente de escritorio rechaza la redirección con ruta, añade a `.env`:
`NEZZEN_OAUTH_REDIRECT_URI=http://127.0.0.1:5173/`. La app completa el inicio de sesión desde la página principal.

## 3. Limitaciones del estado Testing

- Solo pueden entrar los usuarios de prueba (máximo 100).
- **Los refresh tokens caducan a los 7 días.** Nezzen pedirá volver a conectar sin perder la biblioteca.
- Google muestra el aviso de app no verificada.

## 4. Probar el alcance de `drive.file` (pendiente de validar)

Con `NEZZEN_GOOGLE_ACCESS_MODE=picker`:

1. Inicia sesión y elige una carpeta con subcarpetas en el Picker.
2. Revisa en *Carpetas* si aparecen las canciones de las subcarpetas o si la sincronización queda «Parcial».
3. Añade un archivo nuevo a esa carpeta en Drive y pulsa *Actualizar*: ¿aparece?

Anota el resultado en `docs/OAUTH_DESIGN.md` §3. Decide si el modo Community puede usar `drive.file` o necesita `drive.readonly`.
