import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cropSize, drawCrop, type CropOptions } from '../lib/editor'
import { frameDelayMs, playbackFrameCount } from '../lib/format'
import type { Frame, GifSettings } from '../types'

export type DownsizeOptions = { size: boolean; percent: number; remove: boolean; step: number; resolution: boolean; maxWidth: number }
type Tool = 'crop' | 'downsize' | 'convert' | 'optimize' | 'speed' | 'cut'
type Props = {
  frames: Frame[]; settings: GifSettings; disabled: boolean
  onCrop: (options: CropOptions) => void; onDownsize: (options: DownsizeOptions) => void
  onConvert: (format: 'mp4' | 'jpg', frame: number) => void
  onOptimize: () => void; onSpeed: (factor: number) => void; onCut: (startMs: number, endMs: number) => void
  feedback?: ReactNode
}
const TOOLS: [Tool, string][] = [['crop', 'Crop · 비율 자르기'], ['downsize', 'Downsizing · 용량 줄이기'], ['convert', 'Format Convert · 형식 변환'], ['optimize', 'Optimize · 최적화'], ['speed', 'Speed · 속도'], ['cut', 'Cut · 구간 자르기']]

export function AdvancedTools(props: Props) {
  const [tool, setTool] = useState<Tool | null>(null)
  const [ratio, setRatio] = useState('1:1')
  const [fit, setFit] = useState<'contain' | 'cover'>('cover')
  const [background, setBackground] = useState('#ffffff')
  const [x, setX] = useState(0.5), [y, setY] = useState(0.5)
  const [downsize, setDownsize] = useState<DownsizeOptions>({ size: true, percent: 50, remove: false, step: 2, resolution: false, maxWidth: 320 })
  const [factor, setFactor] = useState(2)
  const [start, setStart] = useState(0), [end, setEnd] = useState<number | null>(null)
  const [jpgIndex, setJpgIndex] = useState(1)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const totalMs = props.frames.reduce((sum, frame) => sum + frameDelayMs(frame, props.settings), 0)
  const maxSeconds = totalMs / 1000
  const cutEnd = Math.min(end ?? maxSeconds, maxSeconds)
  const cutStart = Math.min(start, maxSeconds)
  const [a, b] = ratio.split(':').map(Number)
  const crop: CropOptions = { ratio: a / b, fit, background, x, y }
  const blocked = props.disabled || !props.frames.length
  const playbackCount = playbackFrameCount(props.frames.length, props.settings.playback)
  const validJpg = Math.min(Math.max(1, jpgIndex), Math.max(1, playbackCount))

  useEffect(() => {
    const frame = props.frames[0], canvas = canvasRef.current
    if (!frame || !canvas) return
    const size = cropSize(frame, a / b)
    const scale = Math.min(1, 320 / size.width, 240 / size.height)
    canvas.width = Math.max(1, Math.round(size.width * scale)); canvas.height = Math.max(1, Math.round(size.height * scale))
    drawCrop(canvas.getContext('2d')!, frame, canvas.width, canvas.height, { ratio: a / b, fit, background, x, y })
  }, [props.frames, a, b, fit, background, x, y, tool])

  const option = <K extends keyof DownsizeOptions>(key: K, value: DownsizeOptions[K]) => setDownsize(current => ({ ...current, [key]: value }))

  return <section className="panel advanced-tools" aria-label="추가 편집 기능">
    <h2>GIF 편집 기능</h2>
    <div className="tool-tabs" aria-label="편집 기능 선택">{TOOLS.map(([id, title]) => <button key={id} className={`chip ${tool === id ? 'is-on' : ''}`} aria-expanded={tool === id} disabled={props.disabled} onClick={() => setTool(tool === id ? null : id)}>{title}</button>)}</div>
    {tool && <fieldset className="tool-content" disabled={blocked}>
      <legend className="sr-only">{TOOLS.find(([id]) => id === tool)?.[1]}</legend>
      {!props.frames.length && <p className="notice">이미지나 GIF를 먼저 불러와 주세요.</p>}
      {tool === 'crop' && <>
        <p>비율과 빈 공간 처리 방식을 고른 뒤 전체 프레임에 적용합니다. 확대 모드에서는 위치를 조절해 남길 영역을 선택하세요.</p>
        <div className="crop-layout"><div>
          <label className="inline-num">비율<select value={ratio} onChange={e => setRatio(e.target.value)}>{['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3'].map(value => <option key={value}>{value}</option>)}</select></label>
          <label className="option-row"><input type="radio" name="crop-fit" checked={fit === 'cover'} onChange={() => setFit('cover')} />이미지를 확대해 빈 공간 없이 채우기</label>
          <label className="option-row"><input type="radio" name="crop-fit" checked={fit === 'contain'} onChange={() => setFit('contain')} />이미지 전체를 유지하고 빈 공간을 단색으로 채우기</label>
          <label className="inline-num">빈 공간 색상<input type="color" value={background} onChange={e => setBackground(e.target.value)} /></label>
          <label className="field">가로 위치<input aria-label="Crop 가로 위치" type="range" min={0} max={1} step={0.01} value={x} onChange={e => setX(Number(e.target.value))} /></label>
          <label className="field">세로 위치<input aria-label="Crop 세로 위치" type="range" min={0} max={1} step={0.01} value={y} onChange={e => setY(Number(e.target.value))} /></label>
        </div><canvas ref={canvasRef} aria-label="Crop 첫 프레임 미리보기" /></div>
        <button className="btn btn-primary" onClick={() => props.onCrop(crop)}>Crop 적용</button>
      </>}
      {tool === 'downsize' && <>
        <p>체크한 방식만 적용합니다. 프레임을 삭제하면 남는 프레임의 표시 시간을 늘려 전체 길이를 유지합니다.</p>
        <label className="option-row"><input type="checkbox" checked={downsize.size} onChange={e => option('size', e.target.checked)} />사이즈 축소</label>
        <label className="inline-num">현재 출력 크기 기준<select disabled={!downsize.size || blocked} value={downsize.percent} onChange={e => option('percent', Number(e.target.value))}>{[75, 50, 25].map(n => <option key={n} value={n}>{n}% 크기로</option>)}</select></label>
        <label className="option-row"><input type="checkbox" checked={downsize.remove} onChange={e => option('remove', e.target.checked)} />프레임 삭제</label>
        <label className="inline-num">프레임 간격<select disabled={!downsize.remove || blocked} value={downsize.step} onChange={e => option('step', Number(e.target.value))}>{[2, 3, 4].map(n => <option key={n} value={n}>{n}장마다 1장 유지</option>)}</select></label>
        <label className="option-row"><input type="checkbox" checked={downsize.resolution} onChange={e => option('resolution', e.target.checked)} />해상도 낮추기</label>
        <label className="inline-num">최대 가로 해상도<select disabled={!downsize.resolution || blocked} value={downsize.maxWidth} onChange={e => option('maxWidth', Number(e.target.value))}>{[640, 480, 320, 240, 160].map(n => <option key={n} value={n}>{n}px 이하</option>)}</select></label>
        <p className="hint">사이즈와 해상도를 함께 고르면 두 조건을 모두 만족하도록 줄입니다. 이미 작은 이미지는 확대하지 않습니다.</p>
        <button className="btn btn-primary" disabled={blocked || !(downsize.size || downsize.remove || downsize.resolution)} onClick={() => props.onDownsize(downsize)}>체크한 방식 적용</button>
      </>}
      {tool === 'convert' && <>
        <p>현재 편집 결과를 변환합니다. MP4는 애니메이션 한 주기를 무음 영상으로 저장하며, JPG는 선택한 한 장을 저장합니다.</p>
        <label className="inline-num">JPG로 저장할 재생 프레임<input aria-label="JPG 프레임 번호" type="number" min={1} max={Math.max(1, playbackCount)} value={validJpg} onChange={e => setJpgIndex(Number(e.target.value))} /></label>
        <div className="chip-row"><button className="btn btn-primary" onClick={() => props.onConvert('jpg', validJpg - 1)}>JPG로 저장</button><button className="btn btn-primary" onClick={() => props.onConvert('mp4', 0)}>MP4로 변환·저장</button></div>
        <p className="hint">MP4는 브라우저의 H.264 인코딩 지원이 필요합니다. JPG에는 움직임이 포함되지 않습니다.</p>
      </>}
      {tool === 'optimize' && <>
        <p>출력 크기와 재생 시간을 유지하면서 완전히 같은 연속 프레임을 합칩니다. 256색 이내 장면은 색상을 그대로 저장하고, 그 이상이면 GIF의 256색 한도에 맞춥니다.</p>
        <p className="hint">프레임 삭제나 해상도 축소를 강제로 적용하지 않습니다. 이미 최적화된 파일은 용량이 줄지 않을 수 있습니다.</p>
        <button className="btn btn-primary" onClick={props.onOptimize}>Optimize 적용·GIF 생성</button>
      </>}
      {tool === 'speed' && <>
        <p>프레임마다 다른 표시 시간도 같은 배율로 조절합니다. 2배는 빠르게, 0.5배는 느리게 재생합니다.</p>
        <label className="inline-num">현재 속도 대비 배율<select value={factor} onChange={e => setFactor(Number(e.target.value))}>{[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map(n => <option key={n} value={n}>{n}배</option>)}</select></label>
        <button className="btn btn-primary" onClick={() => props.onSpeed(factor)}>Speed 적용</button><p className="hint">프레임당 최소 표시 시간은 20ms입니다. 반복해서 적용하면 현재 속도에 배율을 다시 곱합니다.</p>
      </>}
      {tool === 'cut' && <>
        <p>현재 프레임 순서 기준 전체 {maxSeconds.toFixed(2)}초 중 남길 구간을 선택합니다. 적용 후 GIF 생성·다운로드로 해당 구간을 저장하세요.</p>
        <label className="inline-num">시작(초)<input aria-label="GIF Cut 시작 초" type="number" min={0} max={maxSeconds} step={0.01} value={cutStart} onChange={e => setStart(Math.max(0, Number(e.target.value)))} /></label>
        <label className="inline-num">끝(초)<input aria-label="GIF Cut 끝 초" type="number" min={0} max={maxSeconds} step={0.01} value={cutEnd} onChange={e => setEnd(Math.max(0, Number(e.target.value)))} /></label>
        <p className="hint">잘라낸 구간은 정방향으로 시작하며 이후 Reverse·Speed를 다시 적용할 수 있습니다. GIF의 최소 표시 시간 때문에 경계에서 최대 20ms 차이가 날 수 있습니다.</p>
        <button className="btn btn-primary" disabled={blocked || cutEnd - cutStart < 0.02} onClick={() => { props.onCut(cutStart * 1000, cutEnd * 1000); setStart(0); setEnd(null) }}>선택 구간만 남기기</button>
      </>}
    </fieldset>}
    {tool === 'optimize' && props.feedback}
  </section>
}
