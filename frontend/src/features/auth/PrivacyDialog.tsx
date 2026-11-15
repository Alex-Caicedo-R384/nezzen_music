import { Dialog, DialogContent } from '../../components/ui/dialog'

/** Resumen fiel al funcionamiento real. Texto completo: docs/PRIVACY.md. */
export function PrivacyDialog({ open, onOpenChange, privacyUrl }: { open: boolean; onOpenChange: (v: boolean) => void; privacyUrl?: string | null }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Privacidad" description="Cómo trata Nezzen Music tus datos de Google." className="w-[min(94vw,600px)]">
        <div className="nz-scroll max-h-[60vh] space-y-3 overflow-y-auto pr-1 text-[13px] leading-relaxed text-muted">
          <p>
            Nezzen Music se ejecuta en <strong className="text-fg">tu propio equipo</strong> (Docker, solo accesible en 127.0.0.1). Se comunica
            directamente con Google para iniciar sesión, listar tus carpetas y leer tus archivos de música.
          </p>
          <p>
            <strong className="text-fg">Nezzen no tiene servidores propios</strong>: tus archivos, tu biblioteca y tus tokens de Google no se
            envían a servicios de los autores de Nezzen.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Se guardan en tu equipo: la biblioteca (nombres, tamaños, fechas e IDs de Drive) en SQLite, y los tokens OAuth en un archivo con permisos restringidos (0600) dentro de un volumen de Docker. Nunca se guardan en el navegador.</li>
            <li>Google recibe las peticiones normales de su API (y, como cualquier servicio de Google, aplica su propia política de privacidad).</li>
            <li>Nezzen solo pide acceso de lectura y nunca modifica, mueve ni borra tus archivos de Drive.</li>
            <li>Puedes cerrar sesión, revocar el acceso (también desde myaccount.google.com/permissions) y borrar todos los datos locales de tu cuenta desde el menú de cuenta.</li>
          </ul>
          <p className="text-[12px] text-faint">
            Política completa: <code>docs/PRIVACY.md</code> en el repositorio{privacyUrl && <> o <a className="text-accent underline" href={privacyUrl} target="_blank" rel="noreferrer">en la web del proyecto</a></>}.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
