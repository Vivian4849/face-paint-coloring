import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { AppConfig, Coverage, PatternDef } from './types'
import { hexToRgb, loadImage, Painter, parseMask, type DirtyRect } from './paint'
import { clearProgress, getRecentNames, loadProgress, pushRecentName, saveProgress } from './storage'
import './styles.css'

function todayString(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function assetUrl(path: string): string {
  const base = new URL(import.meta.env.BASE_URL, window.location.href)
  return new URL(path, base).href
}

function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim()
}

const emptyCoverage: Coverage = { done: 0, totalRegions: 0, percent: 0, perRegion: [] }

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [configError, setConfigError] = useState('')
  const [patternIndex, setPatternIndex] = useState(0)
  const [selectedColor, setSelectedColor] = useState(0)
  const [brushPx, setBrushPx] = useState(28)
  const [coverage, setCoverage] = useState<Coverage>(emptyCoverage)
  const [canvasSize, setCanvasSize] = useState(0)
  const [loadError, setLoadError] = useState('')
  const [ready, setReady] = useState(false)
  const [showDownload, setShowDownload] = useState(false)
  const [toast, setToast] = useState('')

  const paintCanvasRef = useRef<HTMLCanvasElement>(null)
  const lineCanvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const painterRef = useRef<Painter | null>(null)
  const lineImgRef = useRef<HTMLImageElement | null>(null)
  const overlayImgRef = useRef<HTMLImageElement | null>(null)
  const patternRef = useRef<PatternDef | null>(null)
  const drawingRef = useRef(false)
  const activeRegionRef = useRef(0)
  const lastPointRef = useRef<{ x: number; y: number } | null>(null)
  const strokePixelsRef = useRef<number[]>([])
  const undoStackRef = useRef<number[][]>([])
  const saveTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const loadSeqRef = useRef(0)

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(''), 2200)
  }, [])

  // 读取管理员维护的 config.json（no-cache，便于推送后尽快看到更新）
  useEffect(() => {
    const url = new URL('config.json', new URL(import.meta.env.BASE_URL, window.location.href)).href
    fetch(url, { cache: 'no-cache' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then((data: AppConfig) => {
        if (!data || !Array.isArray(data.colors) || !Array.isArray(data.patterns) || data.patterns.length === 0) {
          throw new Error('colors / patterns 字段缺失或为空')
        }
        setConfig(data)
        if (typeof data.brushSize === 'number') setBrushPx(data.brushSize)
      })
      .catch((e: unknown) => {
        setConfigError(`配置加载失败：${e instanceof Error ? e.message : String(e)}。请检查 public/config.json。`)
      })
  }, [])

  const flushSave = useCallback(() => {
    const painter = painterRef.current
    const pattern = patternRef.current
    const canvas = paintCanvasRef.current
    if (!painter || !pattern || !canvas) return
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    canvas.getContext('2d')?.putImageData(painter.imageData, 0, 0)
    try {
      const dataUrl = canvas.toDataURL('image/png')
      void saveProgress({
        patternId: pattern.id,
        dataUrl,
        paintedCounts: painter.paintedCounts,
        updatedAt: Date.now(),
      })
    } catch {
      // 导出 dataURL 失败时不影响涂色
    }
  }, [])

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null
      flushSave()
    }, 900)
  }, [flushSave])

  // 加载当前脸谱：线稿 + mask + 本机进度
  useEffect(() => {
    if (!config) return
    const pattern = config.patterns[patternIndex]
    if (!pattern) return
    const seq = ++loadSeqRef.current
    setReady(false)
    setLoadError('')
    flushSave()

    const load = async () => {
      try {
        if (!pattern.mask) {
          throw new Error(`脸谱「${pattern.title}」缺少 mask，无法涂色。请在 config.json 中补充 mask 字段。`)
        }
        const [lineImg, maskImg, overlayImg] = await Promise.all([
          loadImage(assetUrl(pattern.lineArt)),
          loadImage(assetUrl(pattern.mask)),
          pattern.overlay ? loadImage(assetUrl(pattern.overlay)).catch(() => null) : Promise.resolve(null),
        ])
        if (seq !== loadSeqRef.current) return
        const mask = parseMask(maskImg)
        if (mask.totals.length <= 1) {
          throw new Error(`mask 中没有可涂区域：${pattern.mask}。请检查 mask 制作规范。`)
        }
        const painter = new Painter(mask)
        const saved = await loadProgress(pattern.id)
        if (seq !== loadSeqRef.current) return
        if (saved?.dataUrl) {
          try {
            await painter.restore(saved.dataUrl)
          } catch {
            // 损坏的旧进度直接丢弃，从头开始
          }
        }
        if (seq !== loadSeqRef.current) return

        const paintCanvas = paintCanvasRef.current
        if (!paintCanvas) return
        paintCanvas.width = mask.width
        paintCanvas.height = mask.height
        paintCanvas.getContext('2d')?.putImageData(painter.imageData, 0, 0)

        painterRef.current = painter
        lineImgRef.current = lineImg
        overlayImgRef.current = overlayImg
        patternRef.current = pattern
        undoStackRef.current = []
        refreshCoverageWith(painter)
        setReady(true)
      } catch (e) {
        if (seq !== loadSeqRef.current) return
        painterRef.current = null
        setLoadError(e instanceof Error ? e.message : String(e))
      }
    }
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, patternIndex, flushSave])

  const refreshCoverageWith = useCallback(
    (painter: Painter) => {
      if (!config) return
      setCoverage(painter.getCoverage(config.completionThreshold))
    },
    [config],
  )

  // 画布显示尺寸：取舞台短边，保持正方形原图比例。
  // 必须等 config 渲染出 .stage 之后再测量，否则 ref 仍为 null。
  useEffect(() => {
    if (!config) return
    const el = stageRef.current
    if (!el) return
    const update = () => {
      const size = Math.floor(Math.min(el.clientWidth, el.clientHeight))
      setCanvasSize(size > 32 ? size : 0)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [config])

  // 切到后台 / 关闭页面时保存
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushSave()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', flushSave)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', flushSave)
    }
  }, [flushSave])

  const drawLineLayer = useCallback(() => {
    const canvas = lineCanvasRef.current
    const lineImg = lineImgRef.current
    if (!canvas || !lineImg) return
    if (canvas.width !== lineImg.naturalWidth || canvas.height !== lineImg.naturalHeight) {
      canvas.width = lineImg.naturalWidth
      canvas.height = lineImg.naturalHeight
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(lineImg, 0, 0, canvas.width, canvas.height)
    const overlay = overlayImgRef.current
    if (overlay) ctx.drawImage(overlay, 0, 0, canvas.width, canvas.height)
  }, [])

  useEffect(() => {
    if (ready) drawLineLayer()
  }, [ready, drawLineLayer])

  const applyDirty = useCallback((dirty: DirtyRect | null) => {
    if (!dirty || !painterRef.current) return
    const ctx = paintCanvasRef.current?.getContext('2d')
    if (!ctx) return
    const w = dirty.x1 - dirty.x0 + 1
    const h = dirty.y1 - dirty.y0 + 1
    if (w > 0 && h > 0) ctx.putImageData(painterRef.current.imageData, 0, 0, dirty.x0, dirty.y0, w, h)
  }, [])

  const pointFromEvent = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) * canvas.width) / rect.width,
      y: ((e.clientY - rect.top) * canvas.height) / rect.height,
    }
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const painter = painterRef.current
    if (!ready || !painter || !config || e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drawingRef.current = true
    const point = pointFromEvent(e)
    const regionId = painter.regionAt(point.x, point.y)
    activeRegionRef.current = regionId
    lastPointRef.current = point
    strokePixelsRef.current = []
    if (regionId === 0) return
    const color = config.colors[selectedColor]
    if (!color) return
    applyDirty(painter.stroke(point.x, point.y, point.x, point.y, brushPx, hexToRgb(color.hex), regionId, strokePixelsRef.current))
    refreshCoverageWith(painter)
    scheduleSave()
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const painter = painterRef.current
    if (!drawingRef.current || !painter || !config) return
    e.preventDefault()
    const regionId = activeRegionRef.current
    if (regionId === 0) return
    const point = pointFromEvent(e)
    // 落在别的区域（含线稿/背景）就忽略该点，绝不跨区域涂色
    if (painter.regionAt(point.x, point.y) !== regionId) return
    const color = config.colors[selectedColor]
    if (!color) return
    const last = lastPointRef.current ?? point
    applyDirty(painter.stroke(last.x, last.y, point.x, point.y, brushPx, hexToRgb(color.hex), regionId, strokePixelsRef.current))
    lastPointRef.current = point
    refreshCoverageWith(painter)
    scheduleSave()
  }

  const finishStroke = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return
    drawingRef.current = false
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    if (strokePixelsRef.current.length > 0) {
      undoStackRef.current.push(strokePixelsRef.current)
      if (undoStackRef.current.length > 20) undoStackRef.current.shift()
    }
    strokePixelsRef.current = []
    flushSave()
  }

  const handleUndo = useCallback(() => {
    const painter = painterRef.current
    if (!painter) return
    const pixels = undoStackRef.current.pop()
    if (!pixels) return
    painter.undo(pixels)
    paintCanvasRef.current?.getContext('2d')?.putImageData(painter.imageData, 0, 0)
    refreshCoverageWith(painter)
    flushSave()
  }, [flushSave, refreshCoverageWith])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        handleUndo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleUndo])

  const handleReset = () => {
    const painter = painterRef.current
    const pattern = patternRef.current
    if (!painter || !pattern) return
    if (!window.confirm(`确定清空「${pattern.title}」的所有涂色吗？此操作不可撤销。`)) return
    painter.clear()
    undoStackRef.current = []
    const canvas = paintCanvasRef.current
    canvas?.getContext('2d')?.clearRect(0, 0, painter.width, painter.height)
    void clearProgress(pattern.id)
    refreshCoverageWith(painter)
    showToast('已清空当前图')
  }

  const switchPattern = (delta: number) => {
    if (!config) return
    flushSave()
    setPatternIndex((i) => (i + delta + config.patterns.length) % config.patterns.length)
  }

  const handleDownload = (name: string) => {
    const painter = painterRef.current
    if (!painter || !paintCanvasRef.current) return
    try {
      const dateStr = todayString()
      paintCanvasRef.current.getContext('2d')?.putImageData(painter.imageData, 0, 0)
      // 输出最长边至少 1600px；原图更大则保持原尺寸
      const scale = Math.max(1, 1600 / Math.max(painter.width, painter.height))
      const W = Math.round(painter.width * scale)
      const H = Math.round(painter.height * scale)
      const footer = Math.round(W * 0.09)
      const out = document.createElement('canvas')
      out.width = W
      out.height = H + footer
      const ctx = out.getContext('2d')
      if (!ctx) return
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, W, H + footer)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(paintCanvasRef.current, 0, 0, W, H) // 涂色层
      if (lineImgRef.current) ctx.drawImage(lineImgRef.current, 0, 0, W, H) // 线稿置顶
      if (overlayImgRef.current) ctx.drawImage(overlayImgRef.current, 0, 0, W, H)

      const label = `${name}　${dateStr}`
      const fontSize = Math.round(W * 0.036)
      ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.lineJoin = 'round'
      ctx.lineWidth = Math.max(3, fontSize * 0.16)
      ctx.strokeStyle = '#ffffff'
      const ty = H + footer / 2
      ctx.strokeText(label, W / 2, ty)
      ctx.fillStyle = '#1a1a1a'
      ctx.fillText(label, W / 2, ty)

      out.toBlob((blob) => {
        if (!blob) {
          showToast('导出失败，请重试')
          return
        }
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `脸谱涂色_${safeFileName(name)}_${dateStr}.png`
        document.body.appendChild(a)
        a.click()
        a.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 4000)
        pushRecentName(name)
        setShowDownload(false)
        showToast('图片已下载，进度已保留')
      }, 'image/png')
    } catch {
      showToast('导出失败，请重试')
    }
  }

  const currentPattern = config?.patterns[patternIndex]
  const allDone = ready && coverage.totalRegions > 0 && coverage.done === coverage.totalRegions

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">脸谱数字涂色</div>
        <div className="meta">
          {currentPattern ? currentPattern.title : '—'} · 完成 {coverage.done}/{coverage.totalRegions} · {coverage.percent}%
        </div>
      </header>

      {configError && <div className="error-box banner">{configError}</div>}
      {!config && !configError && <div className="loading banner">正在加载配置…</div>}

      {config && (
        <>
          <div className="colorbar" role="group" aria-label="选择颜色">
            {config.colors.map((color, i) => (
              <button
                key={color.id}
                type="button"
                className={`swatch${i === selectedColor ? ' active' : ''}`}
                style={{ backgroundColor: color.hex }}
                aria-label={color.name}
                aria-pressed={i === selectedColor}
                onClick={() => setSelectedColor(i)}
              />
            ))}
          </div>

          <div className="stage" ref={stageRef}>
            <div className="canvas-stack" style={{ width: canvasSize, height: canvasSize }}>
              <canvas
                ref={paintCanvasRef}
                className="paint-canvas"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={finishStroke}
                onPointerCancel={finishStroke}
              />
              <canvas ref={lineCanvasRef} className="line-canvas" />
            </div>
            {loadError && <div className="overlay-box error-box">{loadError}</div>}
            {!ready && !loadError && <div className="overlay-box loading">正在加载脸谱…</div>}
            {allDone && <div className="congrats">全部完成！可以下载啦 🎉</div>}
          </div>

          <div className="brush-row">
            <span>笔刷</span>
            <input
              type="range"
              min={10}
              max={64}
              step={2}
              value={brushPx}
              onChange={(e) => setBrushPx(Number(e.target.value))}
              aria-label="笔刷大小"
            />
          </div>

          <footer className="toolbar">
            <button type="button" onClick={() => switchPattern(-1)}>上一张</button>
            <button type="button" onClick={() => switchPattern(1)}>下一张</button>
            <button type="button" onClick={handleUndo} disabled={!ready}>撤销</button>
            <button type="button" onClick={handleReset} disabled={!ready}>重置</button>
            <button type="button" className="primary" onClick={() => setShowDownload(true)} disabled={!ready}>下载</button>
          </footer>
        </>
      )}

      {showDownload && (
        <DownloadDialog date={todayString()} onCancel={() => setShowDownload(false)} onConfirm={handleDownload} />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  )
}

function DownloadDialog({
  date,
  onCancel,
  onConfirm,
}: {
  date: string
  onCancel: () => void
  onConfirm: (name: string) => void
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const recent = getRecentNames()

  const submit = () => {
    const trimmed = name.trim()
    if (!trimmed) {
      setError('请先填写姓名')
      return
    }
    onConfirm(trimmed)
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal">
        <h2>下载涂色图</h2>
        <label className="field">
          <span>姓名 <em>必填</em></span>
          <input
            autoFocus
            value={name}
            list="recent-names"
            placeholder="请输入姓名"
            onChange={(e) => {
              setName(e.target.value)
              if (error) setError('')
            }}
          />
          <datalist id="recent-names">
            {recent.map((n) => <option key={n} value={n} />)}
          </datalist>
        </label>
        <label className="field">
          <span>日期</span>
          <input value={date} readOnly className="readonly" />
        </label>
        {error && <p className="field-error">{error}</p>}
        <p className="hint">部分区域未完成也可以下载，进度会保留在本机。</p>
        <div className="modal-actions">
          <button type="button" onClick={onCancel}>取消</button>
          <button type="button" className="primary" onClick={submit}>下载 PNG</button>
        </div>
      </div>
    </div>
  )
}
