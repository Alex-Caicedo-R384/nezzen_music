import type { RowData } from "@tanstack/react-table"

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  /** Acciones de la tabla accesibles desde las celdas (▶ sobre la portada). */
  interface TableMeta<TData extends RowData> {
    onPlay?: (track: TData) => void
  }
  interface ColumnMeta<TData extends RowData, TValue> {
    align?: "left" | "right"
  }
}

import { createColumnHelper } from '@tanstack/react-table'
import { AlertTriangle, CloudOff, Trash2 } from 'lucide-react'
import { AVAILABILITY_LABEL, METADATA_LABEL, formatDate, formatDuration, formatSize } from '../../lib/format'
import { cn } from '../../lib/utils'
import type { Track } from '../../types/api'
import { ArtworkCell, TitleText } from './cells'

export { COLUMN_LABELS, PINNED } from './columnMeta'

const col = createColumnHelper<Track>()

const Empty = () => <span className="text-faint">—</span>

export const columns = [
  col.display({
    id: 'select',
    size: 40,
    enableResizing: false,
    enableSorting: false,
    header: ({ table }) => (
      <input
        type="checkbox"
        aria-label="Seleccionar todas las cargadas"
        className="nz-check"
        checked={table.getIsAllRowsSelected()}
        ref={(el) => {
          if (el) el.indeterminate = table.getIsSomeRowsSelected()
        }}
        onChange={table.getToggleAllRowsSelectedHandler()}
      />
    ),
    cell: ({ row }) => (
      <input
        type="checkbox"
        aria-label={`Seleccionar ${row.original.title}`}
        className="nz-check"
        checked={row.getIsSelected()}
        onClick={(e) => e.stopPropagation()}
        onChange={row.getToggleSelectedHandler()}
      />
    ),
  }),
  col.display({
    id: 'artwork',
    size: 68,
    enableResizing: false,
    enableSorting: false,
    header: () => <span className="sr-only">Portada</span>,
    cell: ({ row, table }) => <ArtworkCell track={row.original} onPlay={table.options.meta?.onPlay} />,
  }),
  col.accessor('title', {
    size: 300,
    minSize: 160,
    header: 'Título',
    cell: ({ row }) => {
      const t = row.original
      return (
        <div className="min-w-0">
          <TitleText track={t} />
          {t.title_is_provisional && (
            <p className="truncate text-[11px] text-faint">
              {t.enrichment_state === 'error' ? 'Error al leer etiquetas' : t.enrichment_state === 'enriched' ? 'Sin etiqueta de título · nombre de archivo' : 'Título provisional · nombre de archivo'}
            </p>
          )}
        </div>
      )
    },
  }),
  col.accessor('artist', { size: 170, minSize: 90, header: 'Artista', cell: (c) => c.getValue() ?? <Empty /> }),
  col.accessor('album', { size: 180, minSize: 90, header: 'Álbum', cell: (c) => c.getValue() ?? <Empty /> }),
  col.accessor('duration_ms', {
    size: 88,
    minSize: 70,
    header: 'Duración',
    meta: { align: 'right' },
    cell: (c) => <span className="tabular-nums">{c.getValue() == null ? <Empty /> : formatDuration(c.getValue())}</span>,
  }),
  col.accessor('genre', { size: 130, minSize: 70, header: 'Género', cell: (c) => c.getValue() ?? <Empty /> }),
  col.accessor('year', { size: 70, minSize: 56, header: 'Año', meta: { align: 'right' }, cell: (c) => <span className="tabular-nums">{c.getValue() ?? <Empty />}</span> }),
  col.accessor('modified_utc', {
    size: 120,
    minSize: 90,
    header: 'Modificado',
    sortDescFirst: true,
    cell: (c) => <span className="tabular-nums">{formatDate(c.getValue())}</span>,
  }),
  col.accessor('added_utc', {
    size: 120,
    minSize: 90,
    header: 'Incorporado',
    sortDescFirst: true,
    cell: (c) => <span className="tabular-nums">{formatDate(c.getValue())}</span>,
  }),
  col.accessor('extension', {
    size: 84,
    minSize: 64,
    header: 'Formato',
    cell: (c) => <span className="rounded border border-line px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-muted">{c.getValue()}</span>,
  }),
  col.accessor('size_bytes', {
    size: 90,
    minSize: 70,
    header: 'Tamaño',
    meta: { align: 'right' },
    sortDescFirst: true,
    cell: (c) => <span className="tabular-nums">{formatSize(c.getValue())}</span>,
  }),
  col.accessor('track_number', {
    size: 64,
    minSize: 52,
    header: 'N.º',
    meta: { align: 'right' },
    cell: ({ row }) => {
      const t = row.original
      if (t.track_number == null) return <Empty />
      return <span className="tabular-nums">{t.disc_number && (t.disc_total ?? 0) > 1 ? `${t.disc_number}-` : ''}{t.track_number}</span>
    },
  }),
  col.accessor('bitrate_kbps', {
    size: 90,
    minSize: 70,
    header: 'Bitrate',
    meta: { align: 'right' },
    sortDescFirst: true,
    cell: (c) => <span className="tabular-nums">{c.getValue() == null ? <Empty /> : `${c.getValue()} kbps`}</span>,
  }),
  col.accessor('sample_rate_hz', {
    size: 100,
    minSize: 70,
    header: 'Frecuencia',
    meta: { align: 'right' },
    sortDescFirst: true,
    cell: ({ row }) => {
      const t = row.original
      if (t.sample_rate_hz == null) return <Empty />
      return <span className="tabular-nums">{(t.sample_rate_hz / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} kHz{t.bits_per_sample ? ` · ${t.bits_per_sample} bit` : ''}</span>
    },
  }),
  col.accessor('availability', {
    size: 150,
    minSize: 110,
    header: 'Estado',
    cell: ({ row }) => <StatusCell track={row.original} />,
  }),
]

function StatusCell({ track }: { track: Track }) {
  if (track.availability !== 'available') {
    const Icon = track.availability === 'trashed' || track.availability === 'deleted' ? Trash2 : track.availability === 'missing' ? AlertTriangle : CloudOff
    return (
      <span className="inline-flex items-center gap-1.5 text-amber-500">
        <Icon size={13} />
        {AVAILABILITY_LABEL[track.availability]}
      </span>
    )
  }
  const s = track.enrichment_state
  const tone = s === 'enriched' ? 'bg-emerald-500' : s === 'error' ? 'bg-red-500' : s === 'needs_authorization' ? 'bg-sky-400' : 'bg-amber-400'
  const label = s === 'enriched' ? 'Metadatos leídos' : s === 'error' ? 'Error metadatos' : s === 'needs_authorization' ? 'Requiere autorización' : 'Metadatos pendientes'
  return (
    <span className="inline-flex items-center gap-1.5 text-muted" title={METADATA_LABEL[s]}>
      <span className={cn('size-1.5 rounded-full', tone)} aria-hidden />
      {label}
    </span>
  )
}
