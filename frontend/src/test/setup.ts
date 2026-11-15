import '@testing-library/jest-dom/vitest'

// jsdom no mide el layout: dimensiones fijas para que TanStack Virtual renderice filas.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver
Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 800 })
Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1200 })
// scrollTo real en la medida de jsdom: actualiza scrollTop y emite «scroll» (la tabla
// virtual responde a ese evento para cargar las filas del nuevo rango).
// jsdom no conserva scrollTop (no hay maquetación): se guarda un valor propio.
const scrollTops = new WeakMap<Element, number>()
Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true, get(this: Element) { return scrollTops.get(this) ?? 0 }, set(this: Element, v: number) { scrollTops.set(this, v) } })
Element.prototype.scrollTo = function (this: Element, a?: ScrollToOptions | number, b?: number) {
  const top = typeof a === 'object' ? a?.top : b
  if (top == null) return
  this.scrollTop = top
  this.dispatchEvent(new Event('scroll'))
}

// jsdom no implementa la reproducción: el elemento <audio> se simula de forma controlada.
Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, writable: true, value: function (this: HTMLMediaElement) { this.dispatchEvent(new Event('playing')); return Promise.resolve() } })
Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, writable: true, value: function (this: HTMLMediaElement) { this.dispatchEvent(new Event('pause')) } })
Object.defineProperty(HTMLMediaElement.prototype, 'load', { configurable: true, writable: true, value: function () {} })
Object.defineProperty(HTMLMediaElement.prototype, 'canPlayType', { configurable: true, writable: true, value: (t: string) => (/mpeg|flac|wav|mp4|ogg/.test(t) ? 'probably' : '') })

// jsdom no implementa PointerEvent: sin él, clientX/pointerType no llegan a los manejadores
// onPointer* (barra de progreso con arrastre). Basta con heredar de MouseEvent.
if (typeof globalThis.PointerEvent === 'undefined') {
  class PointerEventPolyfill extends MouseEvent {
    pointerId: number
    pointerType: string
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 1
      this.pointerType = init.pointerType ?? 'mouse'
    }
  }
  globalThis.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent
}
