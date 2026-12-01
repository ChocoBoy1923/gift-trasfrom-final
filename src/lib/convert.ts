import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, canEncodeVideo } from 'mediabunny'
import { playbackSequence, resolveOutputSize } from './format'
import { frameDelay } from './encodeGif'
import { drawFitted, drawTextOverlay, ensureFontsLoaded } from './render'
import type { Frame, GifSettings, TextOverlay } from '../types'

export type ConvertOptions = {
  frames: Frame[]; settings: GifSettings; overlays: TextOverlay[]
  signal?: AbortSignal; onProgress?: (current: number, total: number) => void
}

function draw(ctx: CanvasRenderingContext2D, frame: Frame, options: ConvertOptions, index: number, total: number) {
  const { width, height } = ctx.canvas
  drawFitted(ctx, frame.image, width, height, options.settings.fit, options.settings.background)
  for (const overlay of options.overlays) drawTextOverlay(ctx, overlay, width, height, index, total)
}

export async function convertJpg(options: ConvertOptions, frameIndex: number): Promise<Blob> {
  options.signal?.throwIfAborted()
  const sequence = playbackSequence(options.frames, options.settings.playback)
  const frame = sequence[frameIndex]
  if (!frame) throw new Error('저장할 프레임을 선택해 주세요.')
  await ensureFontsLoaded(options.overlays, options.signal)
  options.signal?.throwIfAborted()
  const size = resolveOutputSize(options.frames, options.settings)
  const canvas = document.createElement('canvas')
  canvas.width = size.width; canvas.height = size.height
  draw(canvas.getContext('2d')!, frame, options, frameIndex, sequence.length)
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('JPG 변환에 실패했습니다.')), 'image/jpeg', 0.95))
  options.signal?.throwIfAborted()
  return blob
}

export async function convertMp4(options: ConvertOptions): Promise<Blob> {
  options.signal?.throwIfAborted()
  const sequence = playbackSequence(options.frames, options.settings.playback)
  if (!sequence.length) throw new Error('GIF나 이미지를 먼저 불러와 주세요.')
  const size = resolveOutputSize(options.frames, options.settings)
  const width = Math.max(16, Math.ceil(size.width / 2) * 2)
  const height = Math.max(16, Math.ceil(size.height / 2) * 2)
  const quality = new Quality('high')
  if (!await canEncodeVideo('avc', { width, height, quality })) {
    throw new Error('이 브라우저는 MP4(H.264) 인코딩을 지원하지 않습니다. 최신 Chrome 또는 Edge에서 다시 시도해 주세요.')
  }
  await ensureFontsLoaded(options.overlays, options.signal)
  options.signal?.throwIfAborted()
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const ctx = canvas.getContext('2d')!
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() })
  const source = new CanvasSource(canvas, { codec: 'avc', quality })
  output.addVideoTrack(source)
  try {
    await output.start()
    let timestamp = 0
    for (const [index, frame] of sequence.entries()) {
      options.signal?.throwIfAborted()
      draw(ctx, frame, options, index, sequence.length)
      const duration = frameDelay(frame, index, sequence.length, options.settings) / 1000
      await source.add(timestamp, duration)
      timestamp += duration
      options.onProgress?.(index + 1, sequence.length)
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    options.signal?.throwIfAborted()
    source.close()
    await output.finalize()
    return new Blob([output.target.buffer!], { type: 'video/mp4' })
  } catch (error) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel()
    throw error
  }
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url; link.download = name
  document.body.appendChild(link); link.click(); link.remove()
  // Keep the URL alive long enough for mobile browsers to start the download.
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
