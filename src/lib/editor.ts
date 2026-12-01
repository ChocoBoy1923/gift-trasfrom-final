import type { Frame, GifSettings, TransformAction } from '../types'
import { frameDelayMs } from './format'

/** Keep the timeline duration when sampling fewer frames. */
export function reduceFrames(frames: Frame[], settings: GifSettings): Frame[] {
  return frames.filter((_, i) => i % 2 === 0).map((frame, i) => ({
    ...frame,
    delayMs: (frame.delayMs ?? settings.delayMs) +
      (frames[i * 2 + 1] ? frames[i * 2 + 1].delayMs ?? settings.delayMs : 0),
  }))
}

export async function transformFrames(frames: Frame[], action: TransformAction): Promise<Frame[]> {
  const { fileToFrame, revokeFrames } = await import('./images')
  const output: Frame[] = []
  try {
    for (const frame of frames) {
      const canvas = document.createElement('canvas')
      const quarter = action === 'left' || action === 'right'
      canvas.width = quarter ? frame.height : frame.width
      canvas.height = quarter ? frame.width : frame.height
      const ctx = canvas.getContext('2d')!
      ctx.translate(canvas.width / 2, canvas.height / 2)
      if (action === 'flip') ctx.scale(-1, 1)
      else if (action === 'vertical') ctx.scale(1, -1)
      else if (action === 'half') ctx.rotate(Math.PI)
      else ctx.rotate(action === 'right' ? Math.PI / 2 : -Math.PI / 2)
      ctx.drawImage(frame.image, -frame.width / 2, -frame.height / 2)
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
        value => value ? resolve(value) : reject(new Error('프레임 변환에 실패했습니다.')), 'image/png'))
      const next = await fileToFrame(new File([blob], frame.name, { type: 'image/png' }))
      output.push({ ...next, id: frame.id, delayMs: frame.delayMs })
    }
    return output
  } catch (error) {
    revokeFrames(output)
    throw error
  }
}

export type CropOptions = { ratio: number; fit: 'contain' | 'cover'; background: string; x: number; y: number }

export function drawCrop(ctx: CanvasRenderingContext2D, frame: Frame, width: number, height: number, options: CropOptions) {
  ctx.fillStyle = options.background
  ctx.fillRect(0, 0, width, height)
  const scale = options.fit === 'cover' ? Math.max(width / frame.width, height / frame.height) : Math.min(width / frame.width, height / frame.height)
  const w = frame.width * scale, h = frame.height * scale
  ctx.drawImage(frame.image, (width - w) * options.x, (height - h) * options.y, w, h)
}

async function rasterFrames(frames: Frame[], render: (canvas: HTMLCanvasElement, frame: Frame) => void): Promise<Frame[]> {
  const { fileToFrame, revokeFrames } = await import('./images')
  const result: Frame[] = []
  try {
    for (const frame of frames) {
      const canvas = document.createElement('canvas')
      render(canvas, frame)
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('이미지 처리에 실패했습니다.')), 'image/png'))
      const next = await fileToFrame(new File([blob], frame.name, { type: 'image/png' }))
      result.push({ ...next, id: frame.id, delayMs: frame.delayMs })
    }
    return result
  } catch (error) { revokeFrames(result); throw error }
}

export function cropSize(frame: Frame, ratio: number) {
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('비율을 확인해 주세요.')
  const width = Math.max(1, Math.min(frame.width, 1280, Math.round(1280 * ratio)))
  return { width, height: Math.max(1, Math.round(width / ratio)) }
}

export function cropFrames(frames: Frame[], options: CropOptions): Promise<Frame[]> {
  if (!frames.length) return Promise.resolve([])
  const size = cropSize(frames[0], options.ratio)
  return rasterFrames(frames, (canvas, frame) => {
    canvas.width = size.width; canvas.height = size.height
    drawCrop(canvas.getContext('2d')!, frame, canvas.width, canvas.height, options)
  })
}

export function resizeFrames(frames: Frame[], maxWidth: number): Promise<Frame[]> {
  return rasterFrames(frames, (canvas, frame) => {
    const scale = Math.min(1, Math.max(16, maxWidth) / frame.width)
    canvas.width = Math.max(1, Math.round(frame.width * scale))
    canvas.height = Math.max(1, Math.round(frame.height * scale))
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(frame.image, 0, 0, canvas.width, canvas.height)
  })
}

export function sampleFrames(frames: Frame[], settings: GifSettings, step: number): Frame[] {
  if (!Number.isFinite(step) || step < 1) throw new Error('프레임 간격을 확인해 주세요.')
  step = Math.max(1, Math.floor(step))
  const result: Frame[] = []
  for (let i = 0; i < frames.length; i += step) {
    result.push({ ...frames[i], delayMs: frames.slice(i, i + step).reduce((sum, frame) => sum + frameDelayMs(frame, settings), 0) })
  }
  return result
}

export function speedFrames(frames: Frame[], settings: GifSettings, factor: number): Frame[] {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error('속도 배율을 확인해 주세요.')
  return frames.map(frame => ({ ...frame, delayMs: Math.max(20, Math.round(frameDelayMs(frame, settings) / factor)) }))
}

export function cutFrames(frames: Frame[], settings: GifSettings, startMs: number, endMs: number): Frame[] {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !(endMs > startMs) || startMs < 0) throw new Error('시작과 끝 시간을 확인해 주세요.')
  let cursor = 0
  return frames.flatMap(frame => {
    const delay = frameDelayMs(frame, settings)
    const overlap = Math.min(cursor + delay, endMs) - Math.max(cursor, startMs)
    cursor += delay
    return overlap > 0.001 ? [{ ...frame, delayMs: Math.max(20, overlap) }] : []
  })
}
