import { useEffect, useState } from 'react'
import type { RefObject } from 'react'

/** Oculta la interfaz inactiva sin quitar controles que la persona está usando. */
export function useCinemaIdle(ref: RefObject<HTMLElement | null>, idleSeconds: number, enabled: boolean) {
  const [state, setState] = useState({ idleSeconds, enabled, visible: true })
  if (state.idleSeconds !== idleSeconds || state.enabled !== enabled) {
    setState({ idleSeconds, enabled, visible: true })
  }
  useEffect(() => {
    const root = ref.current
    if (!root || !enabled || !Number.isFinite(idleSeconds) || idleSeconds <= 0) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const pointers = new Set<number>()
    const keys = new Set<string>()
    let touching = false
    let composing = false
    const clear = () => { clearTimeout(timer); timer = undefined }
    const focusedControl = () => document.activeElement !== root && root.contains(document.activeElement)
    const schedule = () => {
      clear()
      if (document.visibilityState === 'hidden' || focusedControl() || pointers.size || keys.size || touching || composing) return
      timer = setTimeout(() => {
        if (!focusedControl()) setState((previous) => ({ ...previous, visible: false }))
      }, idleSeconds * 1000)
    }
    const activity = () => { setState((previous) => previous.visible ? previous : { ...previous, visible: true }); schedule() }
    const pointerDown = (event: PointerEvent) => { pointers.add(event.pointerId); activity() }
    const pointerUp = (event: PointerEvent) => {
      if (pointers.delete(event.pointerId)) activity()
    }
    const keyDown = (event: KeyboardEvent) => { if (event.key) keys.add(event.key); activity() }
    const keyUp = (event: KeyboardEvent) => { keys.delete(event.key); schedule() }
    const touchStart = () => { touching = true; activity() }
    const touchEnd = (event: TouchEvent) => { touching = event.touches?.length > 0; activity() }
    const compositionStart = () => { composing = true; activity() }
    const compositionEnd = () => { composing = false; activity() }
    const resetInteraction = () => { pointers.clear(); keys.clear(); touching = false; composing = false; activity() }
    root.addEventListener('pointermove', activity, { passive: true })
    root.addEventListener('pointerdown', pointerDown)
    root.addEventListener('wheel', activity, { passive: true })
    root.addEventListener('touchstart', touchStart, { passive: true })
    root.addEventListener('keydown', keyDown)
    root.addEventListener('focusin', activity)
    root.addEventListener('focusout', activity)
    root.addEventListener('input', activity)
    root.addEventListener('compositionstart', compositionStart)
    root.addEventListener('compositionend', compositionEnd)
    window.addEventListener('pointerup', pointerUp)
    window.addEventListener('pointercancel', pointerUp)
    window.addEventListener('touchend', touchEnd, { passive: true })
    window.addEventListener('touchcancel', touchEnd, { passive: true })
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', resetInteraction)
    document.addEventListener('visibilitychange', resetInteraction)
    schedule()
    return () => {
      clear()
      root.removeEventListener('pointermove', activity)
      root.removeEventListener('pointerdown', pointerDown)
      root.removeEventListener('wheel', activity)
      root.removeEventListener('touchstart', touchStart)
      root.removeEventListener('keydown', keyDown)
      root.removeEventListener('focusin', activity)
      root.removeEventListener('focusout', activity)
      root.removeEventListener('input', activity)
      root.removeEventListener('compositionstart', compositionStart)
      root.removeEventListener('compositionend', compositionEnd)
      window.removeEventListener('pointerup', pointerUp)
      window.removeEventListener('pointercancel', pointerUp)
      window.removeEventListener('touchend', touchEnd)
      window.removeEventListener('touchcancel', touchEnd)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', resetInteraction)
      document.removeEventListener('visibilitychange', resetInteraction)
    }
  }, [ref, idleSeconds, enabled])
  return state.visible
}
