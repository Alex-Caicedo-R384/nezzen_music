// Benchmark aislado: API sintética completa, sin cookies ni cuenta real.
// PW=/ruta/a/playwright node frontend/scripts/playback-latency.mjs /tmp/resultados
// Iniciar Vite separado: NEZZEN_BACKEND_URL=http://127.0.0.1:9 NEZZEN_FRONTEND_PORT=5175 npm run dev -- --port 5175
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
const { chromium } = createRequire(import.meta.url)(process.env.PW)
const BASE = process.env.BASE ?? 'http://127.0.0.1:5175'
const OUT = process.argv[2]; mkdirSync(OUT, { recursive: true })

function wav(seconds = 240, rate = 8000) {
  const n = seconds * rate, b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(0.2 * Math.sin(2 * Math.PI * 220 * i / rate) * 32767), 44 + i * 2)
  return b
}
const AUDIO = wav(12)
const ACCOUNT = { id: '33333333-3333-3333-3333-333333333333', email: 'qa@example.com', display_name: 'QA', client_profile: 'developer', access_mode: 'full', connected: true }
const COLORS = [['#2fb8e8', '#14385c'], ['#ff8a3d', '#6b1d4a'], ['#7be05a', '#173d2a'], ['#c45af2', '#2a1050'], ['#f2e15a', '#5a3a10'], ['#f25a7a', '#3a0d20']]
const T = COLORS.map((_, i) => ({
  id: `trk${i}`, title: ['Silencio órbita', 'Marea de fuego', 'Latido norte', 'Neón violeta', 'Sol de bruma', 'Cristal rosa'][i], artist: `Artista ${i + 1}`, album: `Álbum ${i + 1}`, album_artist: null, genre: 'Pop', year: 2020,
  track_number: i + 1, track_total: 6, disc_number: 1, disc_total: 1, duration_ms: 12000, filename: `t${i}.wav`, extension: i % 2 ? 'flac' : 'mp3', size_bytes: AUDIO.length,
  modified_utc: '2026-10-01T10:00:00Z', added_utc: '2026-10-01T10:00:00Z', availability: 'available', enrichment_state: 'enriched', artwork_hash: `art${i}`.padEnd(20, '0'),
  title_is_provisional: false, provisional_title: null, codec: i % 2 ? 'flac' : 'mp3', bitrate_kbps: 320, sample_rate_hz: 44100, bits_per_sample: 16, channels: 2, metadata_error: null, enriched_utc: null, metadata_bytes_read: 0, folder_id: 'f1',
}))
for (let i = T.length; i < Number(process.env.QUEUE_SIZE ?? 4400); i++) T.push({ ...T[i % 6], id: `trk${i}`, title: `${T[i % 6].title} ${i}` })
const prefs = {}
const WARM = new Set(); const CAP = Number(process.env.CAP ?? 16); const order = []; const touch = (id) => { const i = order.indexOf(id); if (i >= 0) order.splice(i, 1); order.push(id); while (order.length > CAP) WARM.delete(order.shift()) }; const INFL = new Map(); const LAT = Number(process.env.LAT ?? 120); const COALESCE = process.env.COALESCE !== '0'; const STATS = { req: 0, drive: 0, coalesced: 0 }
const ART = {}
async function initArt(browser) {
  const p = await browser.newPage({ viewport: { width: 300, height: 300 } })
  for (let i = 0; i < COLORS.length; i++) {
    await p.setContent(`<body style="margin:0"><div style="width:300px;height:300px;background:radial-gradient(circle at 30% 30%, ${COLORS[i][0]}, transparent 65%),linear-gradient(135deg, ${COLORS[i][1]}, #0a0a12)"></div>`)
    ART[`art${i}`] = await p.screenshot({ type: 'png' })
  }
  await p.close()
}
async function handle(r) {
  const url = new URL(r.request().url()), p = url.pathname, sp = url.searchParams, method = r.request().method()
  const json = (b, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) })
  if (p === '/api/health') return json({ status: 'ok', version: 'qa', database: 'ok', schema_revision: '0005', tracks: T.length, folders: 1, authenticated: true, oauth_available: true, sync_running: false })
  if (p === '/api/auth/session') return json({ authenticated: true, account: ACCOUNT })
  if (p.endsWith('/prefetch')) { const id = p.split('/')[3]; if (!WARM.has(id) && !INFL.has(id)) INFL.set(id, new Promise((z) => setTimeout(() => { WARM.add(id); touch(id); INFL.delete(id); z() }, LAT))); return r.fulfill({ status: 204 }) }
  if (p.endsWith('/stream')) {
    const tid = p.split('/')[3]; const rh = r.request().headers().range ?? 'bytes=0-'
    STATS.req++
    if (rh.startsWith('bytes=0-') && INFL.has(tid) && COALESCE) { await INFL.get(tid); STATS.coalesced++ }
    else if (!(WARM.has(tid) && rh.startsWith('bytes=0-'))) { STATS.drive++; await new Promise((z) => setTimeout(z, LAT)) }
    const [, s, e] = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range ?? 'bytes=0-')
    const start = Number(s), end = e ? Math.min(Number(e), AUDIO.length - 1) : AUDIO.length - 1
    return r.fulfill({ status: 206, headers: { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${AUDIO.length}`, 'Content-Length': String(end - start + 1) }, body: AUDIO.subarray(start, end + 1) })
  }
  if (p.endsWith('/artwork')) { const t = T.find((x) => x.id === p.split('/')[3]); return r.fulfill({ status: 200, contentType: 'image/png', body: ART[t.artwork_hash.slice(0, 4)] }) }
  if (/\/lyrics/.test(p)) return json({ track_id: p.split('/')[3], status: 'available', source: 'lrc', synced: true, content: '', offset_ms: 0, language: null, updated_utc: null, fingerprint: null,
    lines: Array.from({ length: 40 }, (_, i) => ({ time_ms: i * 6000, text: ['Bajo la luz de la ciudad', 'Las olas vuelven a cantar', 'Todo lo que fuimos ayer', 'Se queda en este lugar'][i % 4] })) })
  if (p === '/api/tracks' || p === '/api/tracks/search') return json({ items: T.slice(Number(sp.get('offset') ?? 0), Number(sp.get('offset') ?? 0) + Number(sp.get('limit') ?? 200)), total: T.length, offset: Number(sp.get('offset') ?? 0), limit: Number(sp.get('limit') ?? 200) })
  if (p === '/api/tracks/ids') return json({ ids: T.map((t) => t.id), total: T.length, truncated: false })
  if (/\/api\/tracks\/[^/]+\/position$/.test(p)) return json({ index: T.findIndex((t) => t.id === p.split('/')[3]), total: T.length, visible_without_filters: null })
  if (p === '/api/tracks/by-ids') { const ids = sp.getAll('ids'); return json(T.filter((t) => ids.includes(t.id))) }
  if (p.startsWith('/api/preferences/')) { const k = p.split('/')[3]; if (method === 'PUT') prefs[k] = JSON.parse(r.request().postData()).value; return json({ key: k, value: prefs[k] ?? null, updated_utc: null }) }
  if (p === '/api/library/duplicates') return json({ groups: [], total_groups: 0, total_tracks: 0, offset: 0, limit: 50 })
  if (p === '/api/library/stats') return json({ total: T.length, visible: T.length, total_size_bytes: 1, total_duration_ms: 1, by_availability: [], by_metadata: [], by_format: [], folders: 1, last_scan_utc: '2026-10-18T09:00:00Z' })
  if (p === '/api/library/filter-options') return json({ artists: [], albums: [], genres: [], formats: [], availability: [], metadata: [] })
  if (p === '/api/library/values') return json({ items: [], total: 0, offset: 0, limit: 50 })
  if (p === '/api/enrichment/auto') return json({ enabled: false, background: false, complete: true, auto_full: { enabled: false, max_mb: 50, session_mb: 300, used_bytes: 0 }, available: true, state: 'idle', pause_reason: null, message: null, backoff_seconds: 0, queued: { high: 0, medium: 0, low: 0 }, active: [], counts: { pending: 0, enriched: 6, error: 0, needs_authorization: 0 }, needs_authorization_bytes: 0, session: { enriched: 0, failed: 0, skipped: 0, bytes: 0, budget: 1, budget_left: 1 }, cursor: 0, updated_ids: [], reset: false })
  if (p === '/api/enrichment/auto/prioritize') return json({ queued: 0 })
  if (p === '/api/scans/current' || p === '/api/enrichment/current') return json(null)
  if (p === '/api/folders') return json([{ id: 'f1', external_id: 'F', name: 'Música', path: 'Música', status: 'ok' }])
  if (p.startsWith('/api/tracks/')) { const t = T.find((x) => x.id === p.split('/')[3]); return t ? json({ ...t, path: t.filename, source: 'google_drive', external_id: 'x', mime_type: 'audio/wav', folder_name: 'Música' }) : json({}, 404) }
  throw new Error(`Ruta sintética sin handler: ${method} ${p}`)
}


const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
const errors = [], unknown = []
// Ninguna API puede llegar al proxy, ni siquiera si falta una ruta del fixture.
await context.route('**/*', async (route) => {
  const url = new URL(route.request().url())
  if (url.origin !== new URL(BASE).origin) return route.abort()
  if (!url.pathname.startsWith('/api/')) return route.continue()
  try {
    // Caché controlada por cada ensayo: no convertir frío en caliente mediante hover.
    if (url.pathname.endsWith('/prefetch')) return route.fulfill({ status: 204 })
    await handle(route)
  } catch (error) { unknown.push(String(error)); await route.abort() }
})
await initArt(browser)
const page = await context.newPage()
page.on('pageerror', (error) => errors.push(error.message))
await page.addInitScript(() => {
  window.__samples = []; window.__trace = null
  const mark = (type, detail = {}) => {
    if (window.__trace) window.__trace.push({ type, at: performance.now(), ...detail })
  }
  window.__mark = mark
  for (const event of ['click', 'dblclick', 'ended']) document.addEventListener(event, (e) => {
    if (window.__trace && !window.__trace.some((x) => x.type === 'action')) mark('action', { event, label: e.target.closest?.('button')?.getAttribute('aria-label') })
  }, true)
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')
  Object.defineProperty(HTMLMediaElement.prototype, 'src', { ...src, set(value) { mark('src', { value }); src.set.call(this, value) } })
  const play = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (...args) { mark('play-call', { src: this.getAttribute('src') }); return play.apply(this, args) }
  for (const type of ['loadstart', 'loadedmetadata', 'loadeddata', 'canplay', 'playing', 'waiting', 'pause', 'emptied', 'error']) document.addEventListener(type, (e) => {
    if (e.target instanceof HTMLMediaElement) mark(type, { src: e.target.getAttribute('src'), volume: e.target.volume, currentTime: e.target.currentTime })
  }, true)
  new PerformanceObserver((list) => { for (const r of list.getEntries()) if (r.name.includes('/stream')) mark('resource', { src: r.name, requestStart: r.requestStart, responseStart: r.responseStart, responseEnd: r.responseEnd }) }).observe({ type: 'resource', buffered: true })
})
await page.goto(BASE)
await page.getByRole('grid').waitFor()
await page.evaluate(async () => {
  const { usePlayerStore } = await import('/src/features/player/playerStore.ts')
  window.__player = usePlayerStore
  usePlayerStore.subscribe((s, p) => { if (s.currentUid !== p.currentUid) window.__mark('decision', { uid: s.currentUid, id: s.current()?.id }) })
})
await page.waitForFunction(() => window.__player.getState().hydrated)
const results = []
const repetitions = Number(process.env.REPS ?? 5)
const cases = ['direct', 'next', 'previous', 'ended', 'rapid', 'shuffle', 'repeat-all']
for (const cache of ['cold', 'warm']) for (const kind of cases) for (let trial = 0; trial < repetitions; trial++) {
  WARM.clear(); T.forEach(t => WARM.add(t.id))
  await page.evaluate((ids) => {
    window.__trace = null
    const p = window.__player.getState()
    window.__player.setState({ shuffle: false, repeat: 'off' })
    p.replaceQueue(ids, 2)
  }, T.map(t => t.id))
  await page.waitForFunction(() => { const a = document.querySelector('audio'); return a && !a.paused && a.readyState >= 3 && a.src.includes('/trk2/stream') })
  await page.waitForTimeout(120)
  const expected = await page.evaluate((kind) => {
    const p = window.__player.getState()
    if (kind === 'shuffle') p.toggleShuffle()
    if (kind === 'repeat-all') window.__player.setState({ repeat: 'all' })
    const current = window.__player.getState()
    const uid = current.upcoming()[0]
    return kind === 'previous' ? 'trk1' : kind === 'rapid' ? 'trk5' : current.queue.find(q => q.uid === uid)?.id
  }, kind)
  if (cache === 'cold') WARM.clear()
  const reqBefore = { ...STATS }
  await page.evaluate((kind) => {
    window.__trace = []
    const bar = document.querySelector('[aria-label="Reproductor"]')
    const button = name => bar.querySelector(`button[aria-label="${name}"]`)
    if (kind === 'direct') return
    else if (kind === 'ended') { const a = document.querySelector('audio'); a.currentTime = a.duration - 0.05 }
    else if (kind === 'rapid') { button('Siguiente').click(); setTimeout(() => button('Siguiente').click(), 10); setTimeout(() => button('Siguiente').click(), 20) }
    else button(kind === 'previous' ? 'Anterior' : 'Siguiente').click()
  }, kind)
  // La fila no expone un ID público: localizar por texto al medir el clic directo.
  if (kind === 'direct') await page.getByRole('row').filter({ hasText: T[3].title }).first().evaluate(el => el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  await page.waitForFunction((id) => window.__trace?.some(x => x.type === 'playing' && x.src?.includes(`/${id}/stream`)), expected, { timeout: 15000 })
  await page.waitForTimeout(60)
  const trace = await page.evaluate(() => { const t = window.__trace; window.__trace = null; return t })
  const action = trace.find(x => x.type === 'action')
  const decision = trace.find(x => x.type === 'decision' && x.id === expected)
  const src = trace.find(x => x.type === 'src' && x.value.includes(`/${expected}/stream`))
  const playing = trace.find(x => x.type === 'playing' && x.src.includes(`/${expected}/stream`))
  const resource = trace.find(x => x.type === 'resource' && x.src.includes(`/${expected}/stream`))
  const diff = (a, b) => a == null || b == null ? null : Math.round((b - a) * 100) / 100
  const row = { cache, kind, trial, expected, actionDecision: diff(action?.at, decision?.at), decisionSrc: diff(decision?.at, src?.at), srcFirstByte: diff(src?.at, resource?.responseStart), firstBytePlaying: diff(resource?.responseStart, playing?.at), total: diff(action?.at, playing?.at), requests: STATS.req - reqBefore.req, upstream: STATS.drive - reqBefore.drive, trace }
  results.push(row)
  console.log(JSON.stringify({ ...row, trace: undefined }))
}
writeFileSync(`${OUT}/measurements.json`, JSON.stringify({ queueSize: T.length, syntheticFirstByteDelay: LAT, repetitions, results, errors, unknown }, null, 2))
await browser.close()
if (errors.length || unknown.length) throw new Error(JSON.stringify({ errors, unknown }))
