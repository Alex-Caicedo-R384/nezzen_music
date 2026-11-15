/** Normalized upward drift, independent of audio energy and refresh rate. */
export function rise(y: number, speed: number, elapsedMs: number): number {
  const next = y - speed * Math.min(60, Math.max(0, elapsedMs)) / 1000
  return next < -0.02 ? 1.02 : next
}
