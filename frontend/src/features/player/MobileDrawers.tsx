import { Drawer } from '../../components/ui/drawer'
import { DetailsContent } from '../../components/layout/TrackInspector'
import { QueuePanel } from './QueuePanel'
import { useIsNarrow, useUiStore } from './uiStore'
import { LyricsPanel } from '../lyrics/LyricsContent'

/** En pantallas de menos de 1024 px el panel lateral no cabe: detalles y cola se abren
 *  como drawer accesible. En escritorio no se renderizan. */
export function MobileDrawers() {
  const narrow = useIsNarrow()
  const { detailsDrawer, queueDrawer, lyricsDrawer, setDetailsDrawer, setQueueDrawer, setLyricsDrawer } = useUiStore()
  if (!narrow) return null
  return (
    <>
      <Drawer open={detailsDrawer} onOpenChange={setDetailsDrawer} title="Detalles de la canción">
        <DetailsContent showHealth={false} />
      </Drawer>
      <Drawer open={queueDrawer} onOpenChange={setQueueDrawer} title="Cola de reproducción">
        <QueuePanel />
      </Drawer>
      <Drawer open={lyricsDrawer} onOpenChange={setLyricsDrawer} title="Letras de la canción">
        <LyricsPanel />
      </Drawer>
    </>
  )
}
