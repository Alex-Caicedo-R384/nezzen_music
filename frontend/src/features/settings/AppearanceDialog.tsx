import { Check, RotateCcw } from 'lucide-react'
import { Segmented, Switch } from '../../components/ui/controls'
import { Dialog, DialogContent } from '../../components/ui/dialog'
import { cn } from '../../lib/utils'
import { ACCENTS, THEMES, useSettingsStore } from './useSettingsStore'

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="grid gap-1.5">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">{label}</p>
      {children}
      {hint && <p className="text-[11px] text-faint">{hint}</p>}
    </div>
  )
}

export function AppearanceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const s = useSettingsStore()
  const contrast = s.theme === 'contrast'
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Apariencia" description="Se guarda en este navegador y en tu cuenta de Nezzen." className="w-[min(94vw,480px)]">
        <div className="grid max-h-[70vh] gap-4 overflow-y-auto pr-1">
          <Field label="Tema">
            <Segmented label="Tema" value={s.theme} options={THEMES} onChange={s.setTheme} />
          </Field>
          <Field label="Color de acento">
            <div className="flex flex-wrap gap-2.5 p-1" role="radiogroup" aria-label="Color de acento">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  role="radio"
                  aria-checked={s.accent === a.id}
                  aria-label={a.label}
                  title={a.label}
                  onClick={() => s.setAccent(a.id)}
                  className={cn('grid size-8 place-items-center rounded-full ring-offset-2 ring-offset-transparent transition-transform hover:scale-105', s.accent === a.id && 'ring-2 ring-fg')}
                  style={{ background: `linear-gradient(135deg, oklch(0.74 0.16 ${a.hue}), oklch(0.56 0.19 ${a.hue + 20}))` }}
                >
                  {s.accent === a.id && <Check size={14} className="text-white" />}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Estilo de barra de progreso" hint="Se aplica al reproductor, al expandido y al Modo Cine sin interrumpir la canción.">
            <Segmented label="Estilo de barra de progreso" value={s.progressStyle} onChange={s.setProgressStyle} options={[{ id: 'wave', label: 'Ondulada' }, { id: 'classic', label: 'Clásica' }]} />
          </Field>
          {s.progressStyle === 'wave' && (
            <Field label="Intensidad de ondulación">
              <Segmented label="Intensidad de ondulación" value={s.waveIntensity} onChange={s.setWaveIntensity} options={[{ id: 'soft', label: 'Suave' }, { id: 'medium', label: 'Media' }, { id: 'intense', label: 'Intensa' }]} />
            </Field>
          )}
          <Field label="Desenfoque del vidrio" hint={contrast ? 'El alto contraste no usa transparencias.' : undefined}>
            <Segmented
              label="Desenfoque del vidrio"
              value={s.blur}
              onChange={s.setBlur}
              options={[
                { id: 'off', label: 'Ninguno' },
                { id: 'low', label: 'Suave' },
                { id: 'medium', label: 'Medio' },
                { id: 'high', label: 'Intenso' },
              ]}
            />
          </Field>
          <Field label="Transparencia">
            <Segmented
              label="Transparencia"
              value={s.transparency}
              onChange={s.setTransparency}
              options={[
                { id: 'low', label: 'Baja' },
                { id: 'medium', label: 'Media' },
                { id: 'high', label: 'Alta' },
              ]}
            />
          </Field>
          <Field label="Densidad de la tabla">
            <Segmented
              label="Densidad de la tabla"
              value={s.density}
              onChange={s.setDensity}
              options={[
                { id: 'compact', label: 'Compacta' },
                { id: 'normal', label: 'Normal' },
                { id: 'comfortable', label: 'Amplia' },
              ]}
            />
          </Field>
          <Field label="Fondo ambiental" hint={contrast ? 'El alto contraste no usa fondo ambiental.' : 'Tiñe el fondo con el color de la portada seleccionada.'}>
            <Segmented
              label="Fondo ambiental"
              value={s.ambient}
              onChange={s.setAmbient}
              options={[
                { id: 'off', label: 'Desactivado' },
                { id: 'soft', label: 'Suave' },
                { id: 'medium', label: 'Medio' },
                { id: 'strong', label: 'Intenso' },
              ]}
            />
          </Field>
          <div className="grid gap-1 rounded-xl border border-line bg-hover px-3 py-2">
            <Switch checked={s.sidebarOpen} onChange={s.toggleSidebar} label="Barra lateral" />
            <Switch checked={s.rightPanelOpen} onChange={s.toggleRightPanel} label="Panel de detalles" />
          </div>
          <button className="flex items-center justify-center gap-1.5 rounded-full border border-line py-1.5 text-[12px] text-muted hover:bg-hover hover:text-fg" onClick={s.reset}>
            <RotateCcw size={13} /> Restaurar apariencia
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
