import { ChevronDown, ChevronUp, Columns3, RotateCcw } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../../components/ui/dropdown-menu'
import { cn } from '../../lib/utils'
import { COLUMN_LABELS, PINNED } from './columnMeta'
import { useLibraryStore } from './libraryStore'

export function ColumnMenu() {
  const { columnOrder, columnVisibility } = useLibraryStore((s) => s.table)
  const setTable = useLibraryStore((s) => s.setTable)
  const resetTable = useLibraryStore((s) => s.resetTable)
  const movable = columnOrder.filter((c) => !PINNED.has(c))

  const move = (id: string, dir: -1 | 1) => {
    const i = movable.indexOf(id)
    const j = i + dir
    if (j < 0 || j >= movable.length) return
    const next = [...movable]
    ;[next[i], next[j]] = [next[j], next[i]]
    setTable({ columnOrder: [...columnOrder.filter((c) => PINNED.has(c)), ...next] })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[12px] text-muted hover:bg-hover hover:text-fg data-[state=open]:bg-hover data-[state=open]:text-fg" aria-label="Configurar columnas">
        <Columns3 size={14} /> Columnas
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>Mostrar y ordenar</DropdownMenuLabel>
        <ul className="max-h-80 overflow-y-auto" aria-label="Columnas">
          {movable.map((id, i) => {
            const visible = columnVisibility[id] !== false
            return (
              <li key={id} className="flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-hover">
                <label className="flex flex-1 cursor-pointer items-center gap-2.5 px-1 py-1">
                  <input
                    type="checkbox"
                    className="nz-check"
                    checked={visible}
                    onChange={() => setTable({ columnVisibility: { ...columnVisibility, [id]: !visible } })}
                  />
                  <span className={cn(!visible && 'text-faint')}>{COLUMN_LABELS[id]}</span>
                </label>
                <button className="grid size-6 place-items-center rounded text-faint hover:bg-hover hover:text-fg disabled:opacity-30" disabled={i === 0} onClick={() => move(id, -1)} aria-label={`Subir ${COLUMN_LABELS[id]}`}>
                  <ChevronUp size={13} />
                </button>
                <button className="grid size-6 place-items-center rounded text-faint hover:bg-hover hover:text-fg disabled:opacity-30" disabled={i === movable.length - 1} onClick={() => move(id, 1)} aria-label={`Bajar ${COLUMN_LABELS[id]}`}>
                  <ChevronDown size={13} />
                </button>
              </li>
            )
          })}
        </ul>
        <DropdownMenuSeparator />
        <p className="px-2.5 py-1 text-[11px] text-faint">También puedes arrastrar los encabezados y sus bordes.</p>
        <button className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left hover:bg-accent-soft" onClick={resetTable}>
          Restaurar columnas <RotateCcw size={13} />
        </button>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
