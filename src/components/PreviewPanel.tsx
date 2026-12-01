import type { EncodeProgress, GifResult } from '../types'
import { formatBytes, formatDuration } from '../lib/format'

type PreviewPanelProps = {
  canGenerate: boolean
  generating: boolean
  progress: EncodeProgress | null
  result: GifResult | null
  summary: string
  error: string | null
  onGenerate: () => void
  onCancel: () => void
  onDownload: () => void
  title?: string
  hideGenerate?: boolean
}

export function PreviewPanel({
  canGenerate,
  generating,
  progress,
  result,
  summary,
  error,
  onGenerate,
  onCancel,
  onDownload,
  title = '미리보기',
  hideGenerate = false,
}: PreviewPanelProps) {
  const percent =
    progress && progress.total > 0
      ? Math.round((progress.current / progress.total) * 100)
      : 0

  return (
    <section className={`preview ${hideGenerate ? 'optimize-result' : ''}`} aria-label={title}>
      <div className="panel-head">
        <p className="kicker">출력</p>
        <h2>{title}</h2>
      </div>

      <p className="summary">{summary}</p>

      <div className={`stage ${result ? 'has-gif' : ''}`}>
        {generating && (
          <div className="progress-card" role="status" aria-live="polite">
            <p className="progress-label">{hideGenerate ? '최적화 처리 중' : 'GIF 생성 중'}</p>
            <div className="bar" aria-hidden="true">
              <span style={{ width: `${percent}%` }} />
            </div>
            <p className="progress-meta">
              {percent}% · 프레임 {Math.min(progress?.current ?? 0, progress?.total ?? 0)} /{' '}
              {progress?.total ?? 0}
            </p>
            <button type="button" className="btn btn-ghost" onClick={onCancel}>
              취소
            </button>
          </div>
        )}

        {!generating && result && (
          <img className="gif" src={result.url} alt="생성된 GIF 미리보기" />
        )}

        {!generating && !result && (
          <p className="stage-empty">생성하면 이 자리에서 바로 재생됩니다.</p>
        )}
      </div>

      {result && !generating && (
        <p className="result-meta">
          {result.width} × {result.height} · {result.frameCount}프레임 ·{' '}
          {formatDuration(result.durationMs)} · {formatBytes(result.blob.size)}
        </p>
      )}

      {result?.optimization && !generating && <div className="optimization-summary" role="status" aria-live="polite">
        <strong>{result.optimization.reusedOriginal ? '추가 용량 감소 없음 · 원본 유지'
          : result.optimization.beforeBytes === undefined ? '최적화 완료'
          : result.blob.size < result.optimization.beforeBytes ? `용량 ${((1 - result.blob.size / result.optimization.beforeBytes) * 100).toFixed(1)}% 감소`
          : result.blob.size === result.optimization.beforeBytes ? '용량 변화 없음'
          : `용량 ${((result.blob.size / result.optimization.beforeBytes - 1) * 100).toFixed(1)}% 증가`}</strong>
        <p>{result.optimization.beforeBytes !== undefined && <>원본 입력 {formatBytes(result.optimization.beforeBytes)} · </>}결과 {formatBytes(result.blob.size)}</p>
        {result.optimization.reusedOriginal && <p>재생성해도 더 작아지지 않아, 편집되지 않은 원본을 유지했습니다. 더 작은 파일이 필요하면 Downsizing을 사용하세요.</p>}
      </div>}

      {error && <p className="error">{error}</p>}

      <div className="preview-actions">
        {!hideGenerate && <button
          type="button"
          className="btn btn-primary btn-lg"
          disabled={!canGenerate || generating}
          onClick={onGenerate}
        >
          GIF 생성하기
        </button>}
        <button
          type="button"
          className="btn btn-download btn-lg"
          disabled={!result || generating}
          onClick={onDownload}
        >
          {hideGenerate ? '최적화 GIF 다운로드' : 'GIF 다운로드'}
        </button>
      </div>
    </section>
  )
}
