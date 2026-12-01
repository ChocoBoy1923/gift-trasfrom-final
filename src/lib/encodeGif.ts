import { GIFEncoder, applyPalette, quantize } from 'gifenc'
import {
  frameDelayMs,
  loopRepeatValue,
  MIN_FRAME_DELAY_MS,
  playbackSequence,
  QUALITY_COLORS,
} from './format'
import { drawFitted, drawTextOverlay, ensureFontsLoaded } from './render'
import type { Frame, GifResult, GifSettings, TextOverlay } from '../types'

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

export function frameDelay(frame: Frame, index: number, total: number, settings: GifSettings): number {
  let delay = frameDelayMs(frame, settings)
  if (index === 0) delay += settings.firstHoldMs
  if (index === total - 1) delay += settings.lastHoldMs
  return Math.max(MIN_FRAME_DELAY_MS, delay)
}

/** Quantize cumulative timestamps rather than each frame independently to avoid fps drift. */
export function gifFrameDelays(frames: Frame[], settings: GifSettings): number[] {
  let ideal = 0, elapsed = 0
  return frames.map((frame, index) => {
    ideal += frameDelay(frame, index, frames.length, settings)
    const delay = Math.max(MIN_FRAME_DELAY_MS, Math.round(ideal / 10) * 10 - elapsed)
    elapsed += delay
    return delay
  })
}

/** Exact palette mapping avoids quantization when the rendered frame already fits GIF's 256 colors. */
export function exactPalette(rgba: Uint8Array): { palette: number[][]; index: Uint8Array } | null {
  const colors = new Map<number, number>()
  const palette: number[][] = []
  const index = new Uint8Array(rgba.length / 4)
  for (let i = 0; i < rgba.length; i += 4) {
    const key = rgba[i] * 65536 + rgba[i + 1] * 256 + rgba[i + 2]
    let entry = colors.get(key)
    if (entry === undefined) {
      if (palette.length === 256) return null
      entry = palette.length
      colors.set(key, entry)
      palette.push([rgba[i], rgba[i + 1], rgba[i + 2]])
    }
    index[i / 4] = entry
  }
  if (palette.length === 1) palette.push([...palette[0]])
  return { palette, index }
}

/** Only reuse bytes when every pixel-affecting and timing edit is absent. */
export function unchangedOriginalGif(frames: Frame[], settings: GifSettings, overlays: TextOverlay[], width: number, height: number): File | null {
  const source = frames[0]?.sourceGif
  if (!source || source.frameCount !== frames.length || width !== source.width || height !== source.height ||
    settings.playback !== 'forward' || settings.firstHoldMs !== 0 || settings.lastHoldMs !== 0 ||
    loopRepeatValue(settings) !== source.loopRepeat || overlays.some(overlay => overlay.text.trim())) return null
  const unchanged = frames.every((frame, index) => frame.sourceGif?.file === source.file && frame.sourceGif.index === index &&
    frame.sourceGif.opaque && frame.sourceGif.delayMs >= 20 && frame.width === width && frame.height === height &&
    frameDelayMs(frame, settings) === frame.sourceGif.delayMs)
  return unchanged ? source.file : null
}

export async function encodeGif(options: {
  frames: Frame[]
  settings: GifSettings
  overlays: TextOverlay[]
  width: number
  height: number
  signal?: AbortSignal
  onProgress: (current: number, total: number) => void
}): Promise<GifResult> {
  const { frames, settings, overlays, width, height, signal, onProgress } = options
  if (frames.length === 0) {
    throw new Error('이미지가 없습니다.')
  }
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 1280 || height > 1280) throw new Error('출력 크기는 가로·세로 1~1280px 범위여야 합니다.')
  signal?.throwIfAborted()
  await ensureFontsLoaded(overlays, signal)

  const sequence = playbackSequence(frames, settings.playback)
  const total = sequence.length
  const delays = gifFrameDelays(sequence, settings)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  const gif = GIFEncoder()
  const maxColors = settings.optimize ? 256 : QUALITY_COLORS[settings.quality]
  const repeat = loopRepeatValue(settings)
  let pending: { rgba: Uint8Array; delay: number } | null = null
  let encodedCount = 0
  let durationMs = 0
  const flush = () => {
    if (!pending) return
    const exact = settings.optimize ? exactPalette(pending.rgba) : null
    const palette = exact?.palette ?? quantize(pending.rgba, maxColors)
    const index = exact?.index ?? applyPalette(pending.rgba, palette)
    let remaining = pending.delay
    while (remaining > 0) {
      const delay = Math.min(655350, remaining)
      gif.writeFrame(index, width, height, { palette, delay, repeat })
      encodedCount++
      durationMs += Math.round(delay / 10) * 10
      remaining -= delay
    }
    pending = null
  }

  for (let i = 0; i < sequence.length; i += 1) {
    if (signal?.aborted) throw new DOMException('취소되었습니다.', 'AbortError')

    const frame = sequence[i]
    if (!frame) continue

    onProgress(i + 1, total)
    await yieldToUi()
    if (signal?.aborted) throw new DOMException('취소되었습니다.', 'AbortError')

    drawFitted(ctx, frame.image, width, height, settings.fit, settings.background)
    for (const overlay of overlays) drawTextOverlay(ctx, overlay, width, height, i, total)
    const imageData = ctx.getImageData(0, 0, width, height)
    const rgba = new Uint8Array(imageData.data)
    const delay = delays[i]
    const identical = settings.optimize && pending && rgba.every((value, index) => value === pending!.rgba[index])
    if (identical) pending!.delay += delay
    else { flush(); pending = { rgba, delay } }
  }
  flush()
  gif.finish()
  onProgress(total, total)

  const bytes = gif.bytes()
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  let blob = new Blob([copy.buffer], { type: 'image/gif' })
  const sourceFile = frames[0]?.sourceGif?.file
  const beforeBytes = sourceFile && frames.every(frame => frame.sourceGif?.file === sourceFile) ? sourceFile.size : undefined
  let reusedOriginal = false
  if (settings.optimize) {
    const original = unchangedOriginalGif(frames, settings, overlays, width, height)
    if (original && original.size <= blob.size) {
      blob = original.slice(0, original.size, 'image/gif')
      encodedCount = frames.length
      durationMs = frames.reduce((sum, frame) => sum + frameDelayMs(frame, settings), 0)
      reusedOriginal = true
    }
  }
  const url = URL.createObjectURL(blob)

  return {
    blob,
    url,
    width,
    height,
    frameCount: encodedCount,
    durationMs,
    ...(settings.optimize ? { optimization: { beforeBytes, afterBytes: blob.size, reusedOriginal } } : {}),
  }
}
