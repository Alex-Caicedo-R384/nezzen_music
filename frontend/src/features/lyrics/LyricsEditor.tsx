import { detectLyricsTiming, timingLabels, timingHints } from './format'
import { useEffect, useRef, useState } from 'react'
import type { LyricsInput } from '../../types/api'

const MAX_BYTES = 128 * 1024
const bytes = (text: string) => new TextEncoder().encode(text).byteLength
const field = 'w-full rounded-lg border border-line bg-hover px-2.5 py-2 text-[12px] text-fg outline-none focus:border-accent'

export function LyricsEditor({ content, busy, error, onSave, onCancel, hint, saveLabel, onDraftChange }: {
  onDraftChange?: (value: string) => void; hint?: string; saveLabel?: string; content: string | null; synced: boolean; busy: boolean; error: Error | null
  onSave: (body: LyricsInput) => Promise<unknown>; onCancel: () => void
}) {
  const [draft, setDraft] = useState(content ?? '')
  const [format, setFormat] = useState<'auto' | 'text' | 'lrc'>('auto')
  const [localError, setLocalError] = useState<string | null>(null)
  const reader = useRef<FileReader | null>(null)
  const readVersion = useRef(0)
  useEffect(() => {
    if (content !== null && content !== undefined) setDraft(content)
  }, [content])
  useEffect(() => () => { readVersion.current++; reader.current?.abort() }, [])
  const importFile = (file?: File) => {
    if (!file) return
    readVersion.current++
    reader.current?.abort()
    if (file.size > MAX_BYTES) return setLocalError('El archivo supera el límite de 128 KiB.')
    if (!/\.(txt|lrc)$/i.test(file.name)) return setLocalError('Elige un archivo TXT o LRC.')
    const version = readVersion.current
    const next = new FileReader()
    reader.current = next
    next.onerror = () => version === readVersion.current && setLocalError('No se pudo leer el archivo. Vuelve a elegirlo.')
    next.onload = () => {
      if (version !== readVersion.current) return
      const data = new Uint8Array(next.result as ArrayBuffer)
      // Igual que los LRC de Drive: UTF-8 estricto o UTF-16 con BOM. Una
      // codificación inválida no debe reemplazar caracteres ni el borrador.
      const encoding = data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : 'utf-8'
      let text: string
      try {
        text = new TextDecoder(encoding, { fatal: true }).decode(data).replace(/^\uFEFF/, '')
      } catch {
        setLocalError('No se pudo decodificar la letra. Usa UTF-8 o UTF-16 con BOM.')
        return
      }
      if (bytes(text) > MAX_BYTES) return setLocalError('El texto UTF-8 supera el límite de 128 KiB.')
      setDraft(text)
      onDraftChange?.(text)
      setFormat(/\.lrc$/i.test(file.name) ? 'lrc' : 'text')
      setLocalError(null)
    }
    next.readAsArrayBuffer(file)
  }
  const save = async () => {
    setLocalError(null)
    if (!draft.trim()) return setLocalError('Añade el texto de la letra antes de guardarla.')
    if (bytes(draft) > MAX_BYTES) return setLocalError('El texto supera el límite de 128 KiB.')
    try { await onSave({ content: draft, format }) } catch { /* el error de API aparece junto al editor */ }
  }
  return (
    <section className="grid gap-4 border-t border-line pt-5" aria-label="Editor de letras">
      <p className="text-[12px] text-muted">{hint ?? 'Importa un TXT/LRC o corrige el texto. Se guarda en tu cuenta local; Google Drive no se modifica.'}</p>
      <label className="grid gap-1.5 text-[12px] text-muted">Archivo local (máximo 128 KiB)
        <input type="file" accept=".txt,.lrc,text/plain" aria-label="Importar archivo TXT o LRC" disabled={busy} onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = '' }} className="min-w-0 max-w-full text-[11px] file:mr-2 file:rounded-full file:border-0 file:bg-accent-soft file:px-3 file:py-1.5 file:text-accent" />
      </label>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-fg">Tu letra</span>
        <span className="text-[12px] text-accent">{draft.trim() ? timingLabels[format === 'text' ? 'plain' : detectLyricsTiming(draft)] : 'Pega una letra o importa un archivo'}</span>
      </div>
      <label className="grid gap-2 text-[12px] text-muted">
        <span className="sr-only">Letra</span>
        <textarea aria-label="Contenido de la letra" value={draft} disabled={busy} onChange={(e) => { setDraft(e.target.value); onDraftChange?.(e.target.value) }} rows={10} placeholder="Pega aquí la letra. Si incluye tiempos, se detectarán automáticamente." className={`${field} nz-scroll resize-y min-h-48 !bg-panel !p-4 !text-sm leading-loose focus-visible:ring-2 focus-visible:ring-accent/30`} spellCheck={false} />
      </label>
      {draft.trim() && <p className="text-[12px] leading-relaxed text-muted">{timingHints[format === 'text' ? 'plain' : detectLyricsTiming(draft)]}</p>}
      <details className="text-[12px] text-muted">
        <summary className="cursor-pointer py-1 hover:text-fg">Opciones de formato</summary>
        <label className="mt-2 grid gap-1.5">Interpretar como
          <select aria-label="Formato de letra" value={format} disabled={busy} onChange={(e) => setFormat(e.target.value as typeof format)} className={field}>
            <option value="auto">Detectar automáticamente</option><option value="text">Texto sin sincronizar</option><option value="lrc">LRC / Enhanced LRC</option>
          </select>
        </label>
        <p className="mt-2 leading-relaxed">LRC marca cada línea con [mm:ss.xx]. Enhanced LRC añade &lt;mm:ss.xx&gt; delante de cada palabra. Cambiar el formato no crea tiempos nuevos.</p>
      </details>
      {(localError || error) && <p role="alert" className="text-[12px] text-red-400">{localError ?? error?.message}</p>}
      <div className="flex flex-wrap justify-end gap-2 text-[12px]">
        <button className="rounded-full px-3 py-1.5 text-muted hover:bg-hover" disabled={busy} onClick={onCancel}>Cancelar</button>
        <button className="rounded-full bg-accent px-4 py-1.5 font-medium text-accent-fg disabled:opacity-50" disabled={busy} onClick={() => void save()}>{busy ? 'Guardando…' : (saveLabel ?? 'Guardar letra')}</button>
      </div>
    </section>
  )
}
