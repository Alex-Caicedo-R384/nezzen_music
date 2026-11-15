import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCinemaIdle } from './useCinemaIdle'

function Surface({ seconds = 2, enabled = true }: { seconds?: number; enabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const visible = useCinemaIdle(ref, seconds, enabled)
  return <div ref={ref} tabIndex={-1} data-testid="surface" data-visible={visible}><button>Reproducir</button><input aria-label="Ajuste" /></div>
}
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const visible = () => screen.getByTestId('surface').getAttribute('data-visible')
beforeEach(() => vi.useFakeTimers())
afterEach(() => { cleanup(); vi.useRealTimers() })

it('oculta tras inactividad y vuelve a mostrar con movimiento, rueda y teclado', () => {
  render(<Surface />)
  advance(2000)
  expect(visible()).toBe('false')
  for (const event of [fireEvent.pointerMove, fireEvent.wheel, fireEvent.keyDown]) {
    event(screen.getByTestId('surface'))
    expect(visible()).toBe('true')
    fireEvent.keyUp(window)
    advance(2000)
    expect(visible()).toBe('false')
  }
})

it('conserva controles mientras tienen foco y vuelve a contar al salir', () => {
  render(<Surface />)
  act(() => screen.getByRole('button').focus())
  advance(5000)
  expect(visible()).toBe('true')
  act(() => screen.getByRole('button').blur())
  advance(2000)
  expect(visible()).toBe('false')
})

it('no oculta durante un arrastre ni composición de texto', () => {
  render(<Surface />)
  fireEvent.pointerDown(screen.getByTestId('surface'), { pointerId: 1 })
  advance(5000)
  expect(visible()).toBe('true')
  fireEvent.pointerUp(window, { pointerId: 1 })
  advance(2000)
  expect(visible()).toBe('false')
  fireEvent.compositionStart(screen.getByLabelText('Ajuste'))
  advance(5000)
  expect(visible()).toBe('true')
  fireEvent.compositionEnd(screen.getByLabelText('Ajuste'))
  advance(2000)
  expect(visible()).toBe('false')
})

it('cero y modo desactivado mantienen visibles y el desmontaje limpia temporizadores', () => {
  const { rerender, unmount } = render(<Surface seconds={0} />)
  advance(30000)
  expect(visible()).toBe('true')
  rerender(<Surface enabled={false} />)
  advance(30000)
  expect(visible()).toBe('true')
  rerender(<Surface />)
  advance(2000)
  expect(visible()).toBe('false')
  unmount()
  expect(vi.getTimerCount()).toBe(0)
})
