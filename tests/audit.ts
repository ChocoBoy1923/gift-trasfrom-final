import { GIFEncoder } from 'gifenc'
import avifFixture from './fixtures/avif.json'
import { parseGIF } from 'gifuct-js'
import { decodeGif } from '../src/lib/decodeGif'
import { fileToFrame, filesToFrames, revokeFrames } from '../src/lib/images'
import { cropFrames, cropSize, cutFrames, sampleFrames, speedFrames, transformFrames } from '../src/lib/editor'
import { encodeGif, exactPalette, unchangedOriginalGif } from '../src/lib/encodeGif'
import { convertJpg, convertMp4 } from '../src/lib/convert'
import { captureTimes, captureVideoFrames } from '../src/lib/video'
import { createTextOverlay, drawTextOverlay, ensureFontsLoaded, remapCharColors } from '../src/lib/render'
import { estimateDurationMs, formatDuration, frameDelayMs, loopRepeatValue, playbackSequence, reorder, resolveOutputSize } from '../src/lib/format'
import type { Frame, GifSettings, Playback, QualityPreset, FitMode, TransformAction } from '../src/types'

const base: GifSettings = { delayMs: 120, loopMode: 'infinite', loopCount: 3, widthMode: 'original', customWidth: 64,
  fit: 'contain', background: '#ffffff', quality: 'max', playback: 'forward', firstHoldMs: 0, lastHoldMs: 0 }
const rows: { name: string; status: 'pass' | 'fail'; detail?: string; ms: number }[] = []
const resources: Frame[] = []
const assert = (ok: unknown, message = 'assertion failed') => { if (!ok) throw new Error(message) }
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function check(name: string, fn: () => unknown | Promise<unknown>) {
  const started = performance.now()
  document.querySelector('#status')!.textContent = `Running ${rows.length + 1}: ${name}`
  try { await fn(); rows.push({ name, status: 'pass', ms: Math.round(performance.now() - started) }) }
  catch (error) { rows.push({ name, status: 'fail', detail: error instanceof Error ? error.message : String(error), ms: Math.round(performance.now() - started) }) }
  document.querySelector('#results')!.textContent = rows.map(row => `${row.status.toUpperCase()} ${row.name}${row.detail ? ` — ${row.detail}` : ''}`).join('\n')
}
async function rejects(fn: () => Promise<unknown> | unknown, name?: string) {
  try { await fn() } catch (error) { if (name) assert((error as Error).name === name, `expected ${name}, got ${(error as Error).name}`); return }
  throw new Error('expected rejection')
}
async function until(fn: () => unknown, timeout = 15000) {
  const start = performance.now()
  while (!fn()) { if (performance.now() - start > timeout) throw new Error('timeout waiting for UI'); await sleep(15) }
}
function gifFile(count = 3, width = 64, height = 40): File {
  const gif = GIFEncoder(), palette = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]]
  for (let i = 0; i < count; i++) gif.writeFrame(new Uint8Array(width * height).fill(i % 3), width, height, { palette, delay: [60, 140, 200][i % 3] })
  gif.finish(); return new File([new Uint8Array(gif.bytes()).buffer], `${count}-frames.gif`, { type: 'image/gif' })
}
function compactGifFile() {
  const gif = GIFEncoder(), palette = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]]
  for (let i = 0; i < 3; i++) gif.writeFrame(new Uint8Array(64 * 40).fill(i), 64, 40,
    { ...(i === 0 ? { palette } : {}), delay: [60, 140, 200][i], repeat: 0 })
  gif.finish(); return new File([new Uint8Array(gif.bytes()).buffer], 'compact.gif', { type: 'image/gif' })
}
async function loadVideo(blob: Blob) {
  const url = URL.createObjectURL(blob), video = document.createElement('video')
  video.muted = true; video.preload = 'auto'
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('video load timeout')), 10000)
    video.onloadeddata = () => { clearTimeout(timeout); resolve() }
    video.onerror = () => { clearTimeout(timeout); reject(new Error('video load error')) }
    video.src = url
  })
  return { video, dispose: () => { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url) } }
}
async function pngFile(type = 'image/png') {
  const canvas = document.createElement('canvas'); canvas.width = 128; canvas.height = 80
  const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#e03030'; ctx.fillRect(0, 0, 64, 80); ctx.fillStyle = '#2060ff'; ctx.fillRect(64, 0, 64, 80)
  const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), type))
  return new File([blob], `image.${blob.type.split('/')[1]}`, { type: blob.type })
}
function pixel(frame: Frame, x = 0, y = 0) {
  const canvas = document.createElement('canvas'); canvas.width = frame.width; canvas.height = frame.height
  const ctx = canvas.getContext('2d')!; ctx.drawImage(frame.image, 0, 0)
  return [...ctx.getImageData(x, y, 1, 1).data].join(',')
}

const iframe = document.querySelector<HTMLIFrameElement>('#app')!
type App = { w: Window & typeof globalThis; d: Document; downloads: { blob: Blob; name: string }[] }
async function openApp(): Promise<App> {
  const entry = new URLSearchParams(location.search).has('production') ? '/index.html' : '/app.html'
  await new Promise<void>(resolve => { iframe.onload = () => resolve(); iframe.src = `${entry}?audit=${Date.now()}` })
  const w = iframe.contentWindow! as Window & typeof globalThis, d = iframe.contentDocument!
  await until(() => d.querySelector('.advanced-tools'))
  const downloads: App['downloads'] = []
  const original = w.HTMLAnchorElement.prototype.click
  w.HTMLAnchorElement.prototype.click = function () {
    if (this.download) { void w.fetch(this.href).then(r => r.blob()).then(blob => downloads.push({ blob, name: this.download })); return }
    original.call(this)
  }
  return { w, d, downloads }
}
function button(app: App, text: string) {
  const result = [...app.d.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent?.trim() === text)
  assert(result, `missing button: ${text}`); return result!
}
async function click(app: App, text: string) {
  await until(() => !button(app, text).matches(':disabled'))
  button(app, text).click(); await sleep(25)
}
function input(app: App, selector: string, value: string) {
  const el = app.d.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector)!
  assert(el, `missing input ${selector}`)
  const proto = el.tagName === 'SELECT' ? app.w.HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? app.w.HTMLTextAreaElement.prototype : app.w.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
  el.dispatchEvent(new app.w.Event('input', { bubbles: true })); el.dispatchEvent(new app.w.Event('change', { bubbles: true }))
}
async function upload(app: App, files: File[], selector = 'input[type=file]') {
  const dt = new app.w.DataTransfer(); files.forEach(file => dt.items.add(file))
  const el = app.d.querySelector<HTMLInputElement>(selector)!; el.files = dt.files
  el.dispatchEvent(new app.w.Event('change', { bubbles: true }))
  await sleep(25); await until(() => !app.d.body.textContent?.includes('파일을 처리하고 있습니다'))
}
function count(app: App) { return app.d.querySelectorAll('.cell').length }
async function demo(app: App) { await click(app, '샘플로 체험'); await until(() => count(app) === 6 && !button(app, '오른쪽 90°').matches(':disabled')) }
function summary(app: App) { return app.d.querySelector('.preview .summary')!.textContent! }
async function generate(app: App) { await click(app, 'GIF 생성하기'); await until(() => !button(app, 'GIF 생성하기').matches(':disabled') && !!app.d.querySelector('.result-meta')) }

try {
  const frames = await decodeGif(gifFile(), 300); resources.push(...frames)
  const encoder = (fs = frames, settings = base, width = 64, height = 40, extra = {}) => encodeGif({ frames: fs, settings, overlays: [], width, height, onProgress: () => {}, ...extra })
  const inspect = async (result: Awaited<ReturnType<typeof encodeGif>>) => {
    URL.revokeObjectURL(result.url)
    const parsed = parseGIF(await result.blob.arrayBuffer())
    return { parsed, frames: parsed.frames.filter(block => 'image' in block) }
  }

  for (const type of ['image/png', 'image/jpeg', 'image/webp']) await check(`Import ${type}`, async () => {
    const frame = await fileToFrame(await pngFile(type)); resources.push(frame)
    assert(frame.width === 128 && frame.height === 80)
  })
  await check('Import real AVIF fixture', async () => {
    const data = Uint8Array.from(atob(avifFixture.base64), char => char.charCodeAt(0))
    const frame = await fileToFrame(new File([data], 'green.avif', { type: 'image/avif' })); resources.push(frame)
    assert(frame.width > 0 && frame.height > 0)
    const rgb = pixel(frame).split(',').map(Number); assert(rgb[1] > rgb[0] && rgb[1] > rgb[2])
  })
  await check('Import BMP fixture', async () => {
    const bytes = new Uint8Array(54 + 16), view = new DataView(bytes.buffer)
    bytes[0] = 66; bytes[1] = 77; view.setUint32(2, bytes.length, true); view.setUint32(10, 54, true)
    view.setUint32(14, 40, true); view.setInt32(18, 2, true); view.setInt32(22, 2, true)
    view.setUint16(26, 1, true); view.setUint16(28, 24, true); view.setUint32(34, 16, true)
    for (const offset of [54, 57, 62, 65]) bytes.set([0, 0, 255], offset)
    const frame = await fileToFrame(new File([bytes], 'red.bmp', { type: 'image/bmp' })); resources.push(frame)
    assert(frame.width === 2 && frame.height === 2 && pixel(frame) === '255,0,0,255')
  })
  await check('Import SVG dimensions and rendered pixels', async () => {
    const frame = await fileToFrame(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="64" height="40"><rect width="64" height="40" fill="red"/></svg>'], 'image.svg', { type: 'image/svg+xml' })); resources.push(frame)
    assert(frame.width === 64 && pixel(frame) === '255,0,0,255')
  })
  await check('Mixed valid, unsupported and corrupt imports preserve valid files', async () => {
    const result = await filesToFrames([gifFile(), new File(['bad'], 'bad.png', { type: 'image/png' }), new File(['text'], 'readme.txt'), await pngFile()], 0)
    resources.push(...result.frames); assert(result.frames.length === 4 && result.skipped === 1 && result.errors.length === 1)
  })
  for (const n of [1, 2, 300]) await check(`GIF import ${n}-frame boundary`, async () => {
    const result = await filesToFrames([gifFile(n, 4, 4)], 0); resources.push(...result.frames)
    assert(result.frames.length === n)
  })
  await check('GIF import rejects 301 frames without silent truncation', async () => {
    const result = await filesToFrames([gifFile(301, 4, 4)], 0)
    assert(!result.frames.length && result.errors.length === 1)
  })
  await check('Remaining frame capacity is enforced across mixed files', async () => {
    const result = await filesToFrames([await pngFile(), gifFile()], 298); resources.push(...result.frames)
    assert(result.frames.length === 1 && result.errors.length === 1)
  })
  await check('Import rejects unsupported canvas-sized image dimensions', async () => {
    const huge = new File(['<svg xmlns="http://www.w3.org/2000/svg" width="20000" height="1"/>'], 'huge.svg', { type: 'image/svg+xml' })
    await rejects(() => fileToFrame(huge))
  })
  await check('Output dimensions preserve very tall aspect ratios', () => {
    const size = resolveOutputSize([{ ...frames[0], width: 100, height: 10000 }], { ...base, widthMode: '800' })
    assert(size.height === 1280 && Math.abs(size.width / size.height - 0.01) < 0.001)
  })
  await check('Source delay NaN uses safe default instead of poisoning timeline', () => {
    assert(frameDelayMs({ ...frames[0], delayMs: NaN }, base) === 120)
  })
  await check('Duration display carries rounded seconds into next minute', () => {
    assert(formatDuration(119999) === '2분 0초')
  })
  await check('Reorder rejects out-of-range and negative positions', () => {
    assert(reorder([1, 2, 3], -1, 0).join() === '1,2,3', 'negative source changed frames')
    assert(reorder([1, 2, 3], 0, 8).join() === '1,2,3', 'invalid destination changed frames')
  })
  for (const action of ['left', 'right', 'half', 'flip', 'vertical'] as TransformAction[]) await check(`Rotate/flip identity ${action}`, async () => {
    let next = frames
    const times = ['left', 'right'].includes(action) ? 4 : 2
    for (let i = 0; i < times; i++) { next = await transformFrames(next, action); resources.push(...next) }
    assert(next[0].width === frames[0].width && next[0].height === frames[0].height && pixel(next[0]) === pixel(frames[0]))
    assert(next[1].id === frames[1].id && next[1].delayMs === frames[1].delayMs)
  })
  for (const ratio of [1, 4 / 3, 3 / 4, 16 / 9, 9 / 16, 3 / 2, 2 / 3]) for (const fit of ['contain', 'cover'] as const) await check(`Crop ${ratio.toFixed(4)} ${fit}`, async () => {
    const cropped = await cropFrames(frames, { ratio, fit, background: '#ff00ff', x: 0.5, y: 0.5 }); resources.push(...cropped)
    const size = cropSize(frames[0], ratio)
    assert(cropped.length === 3 && cropped[0].width === size.width && cropped[0].height === size.height)
    assert(cropped[1].delayMs === 140)
  })
  for (const step of [2, 3, 4]) await check(`Frame sampling ${step} keeps total duration`, () => {
    assert(estimateDurationMs(sampleFrames(frames, base, step), base) === 400)
  })
  for (const speed of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]) await check(`Speed ${speed}x respects individual delays`, () => {
    const next = speedFrames(frames, base, speed)
    assert(next.every((f, i) => f.delayMs === Math.max(20, Math.round(frames[i].delayMs! / speed))))
  })
  await check('Cut floating-point frame boundary adds no phantom frame', () => {
    const fractional = frames.map(frame => ({ ...frame, delayMs: 100.00000000000001 }))
    const cut = cutFrames(fractional, base, 200, 300)
    assert(cut.length === 1 && Math.abs(cut[0].delayMs! - 100) < 0.001, `got ${cut.length} frames, ${estimateDurationMs(cut, base)}ms`)
  })
  await check('Cut validates NaN and infinite boundaries', async () => {
    await rejects(() => cutFrames(frames, base, 0, Infinity))
    await rejects(() => cutFrames(frames, base, NaN, 100))
  })
  for (const playback of ['forward', 'reverse', 'pingpong'] as Playback[]) for (const quality of ['max', 'high', 'medium', 'small'] as QualityPreset[]) for (const fit of ['contain', 'cover', 'stretch'] as FitMode[]) await check(`GIF export ${playback}/${quality}/${fit}`, async () => {
    const output = await encoder(frames, { ...base, playback, quality, fit })
    const result = await inspect(output)
    assert(result.frames.length === playbackSequence(frames, playback).length)
    assert(result.parsed.lsd.width === 64 && result.parsed.lsd.height === 40)
    assert(result.frames.map(f => f.gce.delay * 10).reduce((a, b) => a + b, 0) === estimateDurationMs(frames, { ...base, playback }))
  })
  for (const mode of ['infinite', 'once', 'count'] as const) await check(`GIF loop extension ${mode}`, async () => {
    const settings = { ...base, loopMode: mode, loopCount: 3 }
    const { parsed } = await inspect(await encoder(frames, settings))
    const apps = parsed.frames.filter(block => 'application' in block)
    assert(mode === 'once' ? apps.length === 0 : apps.length === 1)
    if (mode !== 'once') {
      const app = apps[0] as { application: { blocks: number[] } }
      assert(app.application.blocks[1] + app.application.blocks[2] * 256 === loopRepeatValue(settings))
    }
  })
  await check('GIF loop count is bounded to supported UI range', () => { assert(loopRepeatValue({ ...base, loopMode: 'count', loopCount: 100000 }) === 98) })
  await check('GIF first/last holds are included exactly once', async () => {
    const output = await encoder(frames, { ...base, firstHoldMs: 250, lastHoldMs: 500 })
    const result = await inspect(output); assert(result.frames.map(f => f.gce.delay).join() === '31,14,70')
  })
  await check('GIF 30fps timeline does not drift after centisecond rounding', async () => {
    const fs = Array.from({ length: 30 }, (_, i) => ({ ...frames[i % 3], delayMs: 1000 / 30 }))
    const result = await encoder(fs); URL.revokeObjectURL(result.url)
    assert(result.durationMs === 1000, `got ${result.durationMs}ms`)
  })
  await check('Optimize and ordinary GIF export use the same rounded timeline', async () => {
    const fs = frames.map(() => ({ ...frames[0], delayMs: 25 }))
    const plain = await encoder(fs), optimized = await encoder(fs, { ...base, optimize: true })
    URL.revokeObjectURL(plain.url); URL.revokeObjectURL(optimized.url)
    assert(plain.durationMs === optimized.durationMs, `${plain.durationMs} versus ${optimized.durationMs}`)
  })
  await check('Optimize exact palette at 256-color boundary', () => {
    const rgba = new Uint8Array(257 * 4)
    for (let i = 0; i < 257; i++) { rgba[i * 4] = i % 256; rgba[i * 4 + 1] = Math.floor(i / 256); rgba[i * 4 + 3] = 255 }
    assert(exactPalette(rgba.slice(0, 256 * 4))?.palette.length === 256)
    assert(exactPalette(rgba) === null)
  })
  await check('Optimize long duplicate holds split without GIF delay overflow', async () => {
    const output = await encoder([{ ...frames[0], delayMs: 700000 }], { ...base, optimize: true })
    const result = await inspect(output)
    assert(result.frames.length === 2 && output.durationMs === 700000)
  })
  await check('Optimize keeps original GIF bytes when re-encoding would increase size', async () => {
    const original = compactGifFile(), source = await decodeGif(original, 300); resources.push(...source)
    const result = await encoder(source, { ...base, optimize: true })
    URL.revokeObjectURL(result.url)
    assert(result.blob.size <= original.size, `${result.blob.size} > ${original.size}`)
    assert(result.optimization?.beforeBytes === original.size && result.optimization.reusedOriginal, 'original fallback not reported')
    const a = new Uint8Array(await result.blob.arrayBuffer()), b = new Uint8Array(await original.arrayBuffer())
    assert(a.length === b.length && a.every((v, i) => v === b[i]), 'source bytes not retained')
  })
  await check('Optimize original fallback rejects speed, direction, loop, hold and text edits', () => {
    for (const settings of [{ ...base, playback: 'reverse' as const }, { ...base, loopMode: 'once' as const }, { ...base, firstHoldMs: 50 }]) {
      assert(unchangedOriginalGif(frames, settings, [], 64, 40) === null)
    }
    assert(unchangedOriginalGif(speedFrames(frames, base, 2), base, [], 64, 40) === null)
    assert(unchangedOriginalGif(frames, base, [createTextOverlay({ text: 'keep edit' })], 64, 40) === null)
  })
  await check('Optimize original fallback rejects reordered, removed and transformed frames', async () => {
    assert(unchangedOriginalGif([...frames].reverse(), base, [], 64, 40) === null)
    assert(unchangedOriginalGif(frames.slice(1), base, [], 64, 40) === null)
    const rotated = await transformFrames(frames, 'half'); resources.push(...rotated)
    assert(unchangedOriginalGif(rotated, base, [], 64, 40) === null)
  })
  await check('GIF empty input rejects cleanly', () => rejects(() => encoder([])))
  await check('GIF pre-canceled export rejects AbortError', async () => {
    const controller = new AbortController(); controller.abort()
    await rejects(() => encoder(frames, base, 64, 40, { signal: controller.signal }), 'AbortError')
  })
  await check('GIF cancellation during progress never returns a partial result', async () => {
    const controller = new AbortController()
    await rejects(() => encoder(frames, base, 64, 40, { signal: controller.signal, onProgress: () => controller.abort() }), 'AbortError')
  })
  for (const style of ['meme', 'neon', 'pop', 'hand', 'label'] as const) for (const animation of ['none', 'typing', 'blink', 'bounce'] as const) await check(`Text render ${style}/${animation}`, () => {
    const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 100
    drawTextOverlay(canvas.getContext('2d')!, createTextOverlay({ text: '한글 A🙂\n두 줄', style, animation, charColors: ['#ff0000', '#00ff00'], position: 'center' }), 160, 100, 0, 3)
    assert(canvas.getContext('2d')!.getImageData(0, 0, 160, 100).data.some(value => value))
  })
  await check('Text character colors survive Unicode insertion and deletion', () => {
    assert(remapCharColors('A🙂B', 'XA🙂B', ['red', 'blue', 'green']).join() === ',red,blue,green')
    assert(remapCharColors('A🙂B', 'AB', ['red', 'blue', 'green']).join() === 'red,green')
  })
  await check('Text per-character colors are present in rendered pixels', () => {
    const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 100
    const ctx = canvas.getContext('2d')!
    drawTextOverlay(ctx, createTextOverlay({ text: 'AA', style: 'label', position: 'center', sizePercent: 45, charColors: ['#ff0000', '#0000ff'] }), 160, 100)
    const data = ctx.getImageData(0, 0, 160, 100).data
    let red = false, blue = false
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 240 && data[i + 1] < 10 && data[i + 2] < 10) red = true
      if (data[i + 2] > 240 && data[i] < 10 && data[i + 1] < 10) blue = true
    }
    assert(red && blue, 'character colors missing from export renderer')
  })
  await check('Font network stall falls back without blocking export indefinitely', async () => {
    const original = document.fonts.load
    document.fonts.load = () => new Promise(() => {})
    try {
      const started = performance.now()
      await ensureFontsLoaded([createTextOverlay({ text: 'font fallback' })])
      assert(performance.now() - started < 4500, 'font timeout did not release')
    } finally { document.fonts.load = original }
  })
  await check('Font load can be canceled immediately', async () => {
    const original = document.fonts.load
    document.fonts.load = () => new Promise(() => {})
    const controller = new AbortController()
    try {
      const pending = ensureFontsLoaded([createTextOverlay({ text: 'cancel font' })], controller.signal)
      controller.abort(); await rejects(() => pending, 'AbortError')
    } finally { document.fonts.load = original }
  })
  await check('JPG pre-canceled conversion rejects AbortError', async () => {
    const controller = new AbortController(); controller.abort()
    await rejects(() => convertJpg({ frames, settings: base, overlays: [], signal: controller.signal }, 0), 'AbortError')
  })
  await check('JPG reverse picks the correct playback frame', async () => {
    const blob = await convertJpg({ frames, settings: { ...base, playback: 'reverse' }, overlays: [] }, 0)
    const jpg = await fileToFrame(new File([blob], 'reverse.jpg', { type: 'image/jpeg' })); resources.push(jpg)
    const color = pixel(jpg).split(',').map(Number); assert(color[2] > 240 && color[0] < 10)
  })
  await check('JPG rejects missing frame index', () => rejects(() => convertJpg({ frames, settings: base, overlays: [] }, 50)))
  let mp4: Blob | null = null
  await check('MP4 tiny GIF dimensions are padded to encoder minimum', async () => {
    const tiny = await decodeGif(gifFile(3, 3, 2), 300); resources.push(...tiny)
    const blob = await convertMp4({ frames: tiny, settings: base, overlays: [] })
    const { video, dispose } = await loadVideo(blob)
    try { assert(video.videoWidth >= 16 && video.videoHeight >= 16 && Math.abs(video.duration - 0.4) < 0.03) } finally { dispose() }
  })
  await check('MP4 real encode, odd dimensions and variable-delay duration', async () => {
    mp4 = await convertMp4({ frames, settings: { ...base, widthMode: 'custom', customWidth: 65 }, overlays: [] })
    const { video, dispose } = await loadVideo(mp4)
    try { assert(video.videoWidth % 2 === 0 && video.videoHeight % 2 === 0); assert(Math.abs(video.duration - 0.4) < 0.03) } finally { dispose() }
  })
  await check('MP4 pre-canceled conversion rejects AbortError', async () => {
    const controller = new AbortController(); controller.abort()
    await rejects(() => convertMp4({ frames, settings: base, overlays: [], signal: controller.signal }), 'AbortError')
  })
  await check('MP4 mid-encode cancellation cleans up and allows retry', async () => {
    const controller = new AbortController()
    await rejects(() => convertMp4({ frames, settings: base, overlays: [], signal: controller.signal, onProgress: () => controller.abort() }), 'AbortError')
    const retry = await convertMp4({ frames, settings: base, overlays: [] }); assert(retry.size > 100)
  })
  for (const fps of [5, 8, 10, 15, 20]) await check(`Video actual decode and capture ${fps}fps`, async () => {
    assert(mp4, 'MP4 fixture missing'); const { video, dispose } = await loadVideo(mp4!)
    try {
      const times = captureTimes(0, video.duration, fps, 300)
      const next = await captureVideoFrames({ video, times, baseName: 'capture', onProgress: () => {} }); resources.push(...next)
      assert(next.length === Math.ceil(video.duration * fps))
      assert(pixel(next[0]).split(',').map(Number)[0] > 220, 'first captured frame must be red')
      assert(pixel(next.at(-1)!).split(',').map(Number)[2] > 220, 'last captured frame must be blue')
    } finally { dispose() }
  })
  await check('Video capture cancel at first frame frees partial images', async () => {
    const { video, dispose } = await loadVideo(mp4!), controller = new AbortController()
    try { await rejects(() => captureVideoFrames({ video, times: [0, 0.1, 0.2], baseName: 'cancel', signal: controller.signal, onProgress: () => controller.abort() }), 'AbortError') } finally { dispose() }
  })
  await check('Capture times validates NaN fps and max-frame count', () => {
    assert(captureTimes(0, 1, NaN, 300).length === 0)
    assert(captureTimes(0, 1, 10, NaN).length === 0)
  })
  await check('Capture times caps long video without duplicate endpoint', () => {
    const times = captureTimes(1, 100, 20, 300); assert(times.length === 300 && times[0] === 1 && times.at(-1)! < 100)
  })

  await check('UI empty-state tools cannot mutate or export', async () => {
    const app = await openApp()
    assert(button(app, 'GIF 생성하기').disabled && button(app, 'GIF 다운로드').disabled && button(app, '180° 회전').disabled)
    for (const text of ['Crop · 비율 자르기', 'Downsizing · 용량 줄이기', 'Format Convert · 형식 변환', 'Optimize · 최적화', 'Speed · 속도', 'Cut · 구간 자르기']) await click(app, text)
    assert(count(app) === 0)
  })
  await check('UI GIF + PNG imports and corrupt file notice', async () => {
    const app = await openApp(); await upload(app, [gifFile(), await pngFile(), new File(['bad'], 'broken.gif', { type: 'image/gif' })])
    assert(count(app) === 4 && !!app.d.querySelector('.notice'))
  })
  await check('UI clipboard paste, file drop and frame drag reorder', async () => {
    const app = await openApp(), pasted = new app.w.DataTransfer()
    pasted.items.add(gifFile()); const paste = new app.w.Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', { value: pasted }); app.d.body.dispatchEvent(paste)
    await until(() => count(app) === 3)
    const dropped = new app.w.DataTransfer(); dropped.items.add(await pngFile())
    app.d.querySelector('.dropzone')!.dispatchEvent(new app.w.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dropped }))
    await until(() => count(app) === 4)
    const first = app.d.querySelector('.cell-name')!.textContent
    const transfer = new app.w.DataTransfer(), cells = app.d.querySelectorAll('.cell')
    cells[0].dispatchEvent(new app.w.DragEvent('dragstart', { bubbles: true, dataTransfer: transfer })); await sleep(25)
    cells[2].dispatchEvent(new app.w.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })); await sleep(25)
    assert(app.d.querySelectorAll('.cell-name')[2].textContent === first)
  })
  await check('UI frame reorder, select/delete, undo/redo and clear/restore', async () => {
    const app = await openApp(); await upload(app, [gifFile()])
    const firstName = app.d.querySelector('.cell-name')!.textContent
    ;(app.d.querySelector('[aria-label="오른쪽으로 이동"]') as HTMLButtonElement).click(); await sleep(30)
    assert(app.d.querySelector('.cell-name')!.textContent !== firstName)
    ;(app.d.querySelector('[aria-label="1번 프레임 선택"]') as HTMLInputElement).click(); await sleep(25)
    await click(app, '선택 프레임 삭제'); assert(count(app) === 2)
    await click(app, '실행 취소'); assert(count(app) === 3)
    await click(app, '다시 실행'); assert(count(app) === 2)
    await click(app, '전체 삭제'); assert(count(app) === 0)
    await click(app, '실행 취소'); assert(count(app) === 2)
    const url = app.d.querySelector<HTMLImageElement>('.cell-thumb img')!.src
    assert((await app.w.fetch(url)).ok, 'undo restored a revoked image URL')
  })
  await check('UI Crop apply and one-step undo restore original output', async () => {
    const app = await openApp(); await demo(app); const original = summary(app)
    await click(app, 'Crop · 비율 자르기'); input(app, '.advanced-tools select', '1:1'); await click(app, 'Crop 적용')
    await until(() => !button(app, 'Crop 적용').matches(':disabled')); assert(summary(app).includes('640 × 640'), `crop result: ${summary(app)}`)
    await click(app, '실행 취소'); assert(summary(app) === original, `undo: ${summary(app)}, expected: ${original}`)
  })
  await check('UI all transforms preserve frames and undo restores pixels', async () => {
    const app = await openApp(); await upload(app, [await pngFile()])
    const original = summary(app)
    for (const action of ['오른쪽 90°', '180° 회전', '270° 회전', '좌우 반전', '상하 반전']) {
      await click(app, action); await until(() => !button(app, action).matches(':disabled'))
      assert(count(app) === 1)
      await click(app, '실행 취소'); assert(summary(app) === original)
      const image = app.d.querySelector<HTMLImageElement>('.cell-thumb img')!
      assert((await app.w.fetch(image.src)).ok, `${action} revoked undo URL`)
    }
  })
  await check('UI all Downsizing options unchecked disables apply', async () => {
    const app = await openApp(); await upload(app, [gifFile()]); await click(app, 'Downsizing · 용량 줄이기')
    ;(app.d.querySelector('.advanced-tools input[type=checkbox]') as HTMLInputElement).click(); await sleep(25)
    assert(button(app, '체크한 방식 적용').matches(':disabled'))
  })
  for (let mask = 1; mask <= 7; mask++) await check(`UI Downsizing checkbox combination ${mask}`, async () => {
    const app = await openApp(); await demo(app); await click(app, 'Downsizing · 용량 줄이기')
    const boxes = [...app.d.querySelectorAll<HTMLInputElement>('.advanced-tools input[type=checkbox]')]
    boxes.forEach((el, i) => { if (el.checked !== Boolean(mask & (1 << i))) el.click() })
    await sleep(25)
    if (mask & 4) {
      const selects = [...app.d.querySelectorAll('select')]
      selects.at(-1)!.setAttribute('data-audit-resolution', '')
      input(app, '[data-audit-resolution]', '160')
    }
    await click(app, '체크한 방식 적용'); await until(() => !button(app, '체크한 방식 적용').matches(':disabled'))
    assert(count(app) === (mask & 2 ? 3 : 6)); assert(summary(app).includes('720ms'))
    const expectedWidth = mask & 4 ? 160 : mask & 1 ? 240 : 480
    assert(summary(app).startsWith(`${expectedWidth} ×`), summary(app))
  })
  await check('UI speed, Cut, keyboard undo and redo stay atomic', async () => {
    const app = await openApp(); await upload(app, [gifFile()]); await click(app, 'Speed · 속도'); await click(app, 'Speed 적용')
    assert(summary(app).includes('200ms'))
    await click(app, 'Cut · 구간 자르기'); input(app, '[aria-label="GIF Cut 시작 초"]', '0.03'); input(app, '[aria-label="GIF Cut 끝 초"]', '0.1')
    await click(app, '선택 구간만 남기기'); assert(count(app) === 1 && summary(app).includes('70ms'))
    app.w.dispatchEvent(new app.w.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); await sleep(30)
    assert(count(app) === 3 && summary(app).includes('200ms'))
  })
  await check('UI text presets, 6 overlays, character colors and deletion', async () => {
    const app = await openApp(); await upload(app, [gifFile()]); input(app, 'textarea', '한글🙂A'); await sleep(30)
    for (const style of ['밈 굵은체', '네온', '팝 그림자', '손글씨', '자막 라벨']) await click(app, style)
    for (const animation of ['고정', '타자 효과', '깜빡임', '통통']) await click(app, animation)
    for (const position of ['위', '가운데', '아래']) await click(app, position)
    ;(app.d.querySelector('.char-tile') as HTMLButtonElement).click(); await sleep(20)
    ;(app.d.querySelector('[aria-label="선택한 글자를 #ff4d4f 색으로"]') as HTMLButtonElement).click(); await sleep(20)
    assert(app.d.querySelector<HTMLButtonElement>('.char-tile')?.style.color === 'rgb(255, 77, 79)')
    for (let i = 1; i < 6; i++) await click(app, '+ 문구 추가')
    assert(button(app, '+ 문구 추가').disabled)
    const remove = [...app.d.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent?.includes('번 문구 삭제'))!; remove.click(); await sleep(25)
    assert(!button(app, '+ 문구 추가').matches(':disabled'))
    await generate(app); assert(!!app.d.querySelector('.gif'))
  })
  await check('UI dragging a text overlay moves its rendered pixels', async () => {
    const app = await openApp(); await upload(app, [gifFile(1)]); input(app, 'textarea', 'AB')
    const canvas = app.d.querySelector<HTMLCanvasElement>('.text-preview canvas')!
    const center = () => {
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      let x = 0, y = 0, count = 0
      for (let i = 0; i < data.length; i += 4) if (data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235) {
        x += (i / 4) % canvas.width; y += Math.floor(i / 4 / canvas.width); count++
      }
      return count ? { x: x / count, y: y / count } : null
    }
    await until(() => center())
    const rect = canvas.getBoundingClientRect()
    const dispatch = (type: string, x: number, y: number) => canvas.dispatchEvent(new app.w.PointerEvent(type, {
      bubbles: true, pointerId: 7, pointerType: 'mouse', buttons: type === 'pointerup' ? 0 : 1,
      clientX: rect.left + rect.width * x, clientY: rect.top + rect.height * y,
    }))
    dispatch('pointerdown', 0.5, 0.5); await sleep(35)
    dispatch('pointermove', 0.25, 0.25); await sleep(35)
    dispatch('pointerup', 0.25, 0.25)
    await until(() => { const point = center(); return point && point.x < canvas.width * 0.4 && point.y < canvas.height * 0.4 })
  })
  await check('UI one-shot live preview stops on last frame', async () => {
    const app = await openApp(); await upload(app, [gifFile()]); await click(app, '1회'); await sleep(850)
    const canvas = app.d.querySelector<HTMLCanvasElement>('.text-preview canvas')!
    const rgba = canvas.getContext('2d')!.getImageData(10, 10, 1, 1).data
    assert(rgba[2] > 240 && rgba[0] < 10, `preview did not stop on blue last frame: ${[...rgba]}`)
  })
  await check('UI first-frame hold affects live preview as well as saved GIF', async () => {
    const app = await openApp(); await upload(app, [gifFile()])
    input(app, '.hold-grid input[type=range]', '1000'); await sleep(650)
    const canvas = app.d.querySelector<HTMLCanvasElement>('.text-preview canvas')!
    const rgba = canvas.getContext('2d')!.getImageData(10, 10, 1, 1).data
    assert(rgba[0] > 240 && rgba[2] < 10, 'first hold not applied in preview')
  })
  await check('UI tall image preview remains bounded and can export', async () => {
    const file = new File(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="5000"><rect width="10" height="5000" fill="red"/></svg>'], 'tall.svg', { type: 'image/svg+xml' })
    const app = await openApp(); await upload(app, [file])
    const canvas = app.d.querySelector<HTMLCanvasElement>('.text-preview canvas')!
    assert(canvas.width >= 1 && canvas.height <= 480)
    await generate(app); assert(!!app.d.querySelector('.gif'))
  })
  await check('UI repeated undo/redo and branch edit retain live image resources', async () => {
    const app = await openApp(); await upload(app, [gifFile()])
    for (let i = 0; i < 35; i++) await click(app, '순서 반전')
    for (let i = 0; i < 30; i++) await click(app, '실행 취소')
    assert(button(app, '실행 취소').disabled && !button(app, '다시 실행').disabled)
    for (let i = 0; i < 5; i++) await click(app, '다시 실행')
    await click(app, '순서 반전'); assert(button(app, '다시 실행').disabled)
    for (const image of app.d.querySelectorAll<HTMLImageElement>('.cell-thumb img')) assert((await app.w.fetch(image.src)).ok)
  })
  await check('UI decimal frame duration can be typed and invalid value rolls back on blur', async () => {
    const app = await openApp(); await upload(app, [gifFile()])
    const selector = '.cell input[type=number]'
    const el = app.d.querySelector<HTMLInputElement>(selector)!; el.focus(); input(app, selector, '0.25'); await sleep(25); el.blur(); await sleep(25)
    assert(Number(el.value) === 0.25 && summary(app).includes('590ms'))
    el.focus(); input(app, selector, '-1'); el.blur(); await sleep(25); assert(Number(el.value) === 0.25)
  })
  await check('UI error recovery after unsupported MP4 encoder', async () => {
    const app = await openApp(); await upload(app, [gifFile()]); await click(app, 'Format Convert · 형식 변환')
    const global = app.w as unknown as { VideoEncoder: unknown }, original = global.VideoEncoder
    global.VideoEncoder = undefined
    try {
      await click(app, 'MP4로 변환·저장'); await until(() => !!app.d.querySelector('.error'))
      assert(app.d.querySelector('.error')!.textContent!.includes('H.264'))
    } finally { global.VideoEncoder = original }
    await click(app, 'JPG로 저장'); await until(() => app.downloads.length === 1)
    assert(app.downloads[0].blob.type === 'image/jpeg')
  })
  await check('UI GIF, JPG and MP4 download contents and filename extensions', async () => {
    const app = await openApp(); await upload(app, [gifFile()]); await generate(app); await click(app, 'GIF 다운로드')
    await until(() => app.downloads.length === 1)
    assert(app.downloads[0].name.endsWith('.gif') && app.downloads[0].blob.type === 'image/gif')
    await click(app, 'Format Convert · 형식 변환'); await click(app, 'JPG로 저장'); await until(() => app.downloads.length === 2)
    assert(app.downloads[1].name.endsWith('.jpg') && app.downloads[1].blob.type === 'image/jpeg')
    await until(() => !button(app, 'MP4로 변환·저장').matches(':disabled')); await click(app, 'MP4로 변환·저장'); await until(() => app.downloads.length === 3)
    assert(app.downloads[2].name.endsWith('.mp4') && app.downloads[2].blob.type === 'video/mp4')
  })
  await check('UI Optimize shows result and before/after size immediately below its own controls', async () => {
    const app = await openApp(); await upload(app, [compactGifFile()]); await click(app, '원본')
    await click(app, 'Optimize · 최적화'); await click(app, 'Optimize 적용·GIF 생성')
    await until(() => !!app.d.querySelector('.advanced-tools .optimize-result .result-meta'))
    const panel = app.d.querySelector('.advanced-tools .optimize-result')!
    assert(panel.textContent!.includes('원본 입력') && panel.textContent!.includes('원본 유지'))
    await click(app, '최적화 GIF 다운로드'); await until(() => app.downloads.length === 1)
    assert(app.downloads[0].blob.size === compactGifFile().size)
  })
  await check('UI Optimize progress cancellation remains enabled outside disabled edit controls', async () => {
    const app = await openApp(); await upload(app, [gifFile(60)])
    await click(app, 'Optimize · 최적화'); button(app, 'Optimize 적용·GIF 생성').click()
    await until(() => !!app.d.querySelector('.advanced-tools .optimize-result .progress-card button'))
    const cancel = app.d.querySelector<HTMLButtonElement>('.advanced-tools .optimize-result .progress-card button')!
    assert(!cancel.matches(':disabled'), 'cancel inherited disabled fieldset')
    cancel.click(); await until(() => !button(app, 'GIF 생성하기').disabled)
    assert(!app.d.querySelector('.advanced-tools .optimize-result .gif'))
  })
  await check('UI generation cancel and successful retry', async () => {
    const app = await openApp(); await upload(app, [gifFile(60)])
    button(app, 'GIF 생성하기').click(); await until(() => [...app.d.querySelectorAll('button')].some(el => el.textContent?.trim() === '취소'))
    await click(app, '취소'); await until(() => !button(app, 'GIF 생성하기').matches(':disabled'))
    assert(!app.d.querySelector('.gif')); await generate(app); assert(!!app.d.querySelector('.gif'))
  })
  await check('UI MP4 cancel suppresses download and can retry JPG', async () => {
    const app = await openApp(); await upload(app, [gifFile(60)])
    await click(app, 'Format Convert · 형식 변환'); await click(app, 'MP4로 변환·저장')
    await click(app, '변환 취소'); await until(() => !button(app, 'JPG로 저장').matches(':disabled'))
    assert(app.downloads.length === 0)
    await click(app, 'JPG로 저장'); await until(() => app.downloads.length === 1)
  })
  await check('UI video upload, interval capture, undo restores previous frames', async () => {
    const app = await openApp(); await upload(app, [gifFile(1)]); await click(app, '동영상 → GIF')
    await upload(app, [new File([mp4!], 'fixture.mp4', { type: 'video/mp4' })])
    await until(() => !button(app, '구간 프레임 캡처').matches(':disabled'))
    button(app, '구간 프레임 캡처').click(); await until(() => [...app.d.querySelectorAll('button')].some(el => el.textContent?.trim() === '캡처 취소'))
    await click(app, '캡처 취소'); await until(() => !button(app, '구간 프레임 캡처').matches(':disabled'))
    assert(count(app) === 1)
    await click(app, '구간 프레임 캡처'); await until(() => count(app) > 1 && !button(app, '실행 취소').matches(':disabled'))
    await click(app, '실행 취소'); assert(count(app) === 1, 'capture requires multiple undos')
  })
  await check('UI numeric settings enforce upper bounds', async () => {
    const app = await openApp(); await upload(app, [gifFile()]); await click(app, '횟수 지정')
    input(app, '.workspace input[type=number]', '100000'); await sleep(25)
    assert(Number(app.d.querySelector<HTMLInputElement>('.workspace input[type=number]')!.value) <= 99)
  })
  await check('UI mobile layout and all tool panels fit 375px viewport', async () => {
    iframe.style.width = '375px'; const app = await openApp(); await upload(app, [gifFile()])
    for (const tool of ['Crop · 비율 자르기', 'Downsizing · 용량 줄이기', 'Format Convert · 형식 변환', 'Optimize · 최적화', 'Speed · 속도', 'Cut · 구간 자르기']) {
      await click(app, tool); assert(app.d.documentElement.scrollWidth <= 377, `${tool}: page overflow ${app.d.documentElement.scrollWidth}`)
    }
    iframe.style.width = '1100px'
  })
} catch (error) {
  rows.push({ name: 'Audit setup', status: 'fail', detail: String(error), ms: 0 })
} finally {
  iframe.src = 'about:blank'; revokeFrames(resources)
  const passed = rows.filter(row => row.status === 'pass').length, failed = rows.length - passed
  document.querySelector('#status')!.textContent = `COMPLETE: ${passed} passed, ${failed} failed, ${rows.length} total`
  document.querySelector('#results')!.textContent = rows.map(row => `${row.status.toUpperCase()} ${row.name}${row.detail ? ` — ${row.detail}` : ''}`).join('\n')
  const report = { entry: new URLSearchParams(location.search).has('production') ? 'index.html' : 'app.html', passed, failed, total: rows.length, cases: rows }
  document.querySelector('#report')!.textContent = JSON.stringify(report, null, 2)
  await fetch('/__audit-report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) }).catch(() => {})
}
