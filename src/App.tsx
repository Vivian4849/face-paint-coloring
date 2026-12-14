import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { AppConfig, Coverage, PatternDef } from './types'
import { hexToRgb, Painter, type DirtyRect } from './paint'
import { assetUrl, getImage, getMask, isMaskReady, preloadPatternImages, warmMask } from './assets'
import { loadConfig } from './config'
import { Bi, ButtonBi, bi } from './i18n'
import { clearProgress, getRecentNames, loadProgress, pushRecentName, saveProgress } from './storage'
import './styles.css'

function todayString(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim()
}

/** 让浏览器先把上一帧画出来，再执行耗时的 mask 解析 */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve())
    else window.setTimeout(resolve, 16)
  })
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
    toastTimerRef.current = window.setTimeout(() => setToast(''), 2600)
  }, [])

  // 读取管理员维护的 config.json（main.tsx 在启动时已开始请求，这里直接复用）
  useEffect(() => {
    let alive = true
    loadConfig()
      .then((data) => {
        if (!alive) return
        setConfig(data)
        if (typeof data.brushSize === 'number') setBrushPx(data.brushSize)
      })
      .catch((e: unknown) => {
        if (!alive) return
        const reason = e instanceof Error ? e.message : String(e)
        setConfigError(
          `${bi('配置加载失败', 'Failed to load config')}：${reason}。` +
            `${bi('请检查 public/config.json', 'Please check public/config.json')}。`,
        )
      })
    return () => {
      alive = false
    }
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

  const refreshCoverageWith = useCallback(
    (painter: Painter) => {
      if (!config) return
      setCoverage(painter.getCoverage(config.completionThreshold))
    },
    [config],
  )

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

  // 加载当前脸谱：图片（有缓存则瞬间）→ 先显示线稿 → 下一帧再解析 mask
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
          throw new Error(
            `脸谱「${pattern.title}」缺少 mask，无法涂色。` +
              `Pattern "${pattern.titleEn ?? pattern.title}" has no mask. ` +
              `${bi('请在 config.json 中补充 mask 字段', 'Please add a "mask" field in config.json')}。`,
          )
        }
        const maskUrl = assetUrl(pattern.mask)
        // mask 先只下载不解析：解析是同步的，会阻塞画面，留到线稿显示之后再算
        const maskImgTask = getImage(maskUrl)
        const [lineImg, overlayImg] = await Promise.all([
          getImage(assetUrl(pattern.lineArt)),
          pattern.overlay ? getImage(assetUrl(pattern.overlay)).catch(() => null) : Promise.resolve(null),
        ])
        if (seq !== loadSeqRef.current) return

        // 先把线稿画出来：学生一进页面就能看到图，不用等 mask 解析
        lineImgRef.current = lineImg
        overlayImgRef.current = overlayImg
        drawLineLayer()

        await nextFrame()
        if (seq !== loadSeqRef.current) return

        await maskImgTask
        const mask = await getMask(maskUrl)
        if (seq !== loadSeqRef.current) return
        if (mask.totals.length <= 1) {
          throw new Error(
            `mask 中没有可涂区域：${pattern.mask}。` +
              `No paintable region found in mask: ${pattern.mask}。` +
              `${bi('请检查 mask 制作规范', 'Please check the mask spec in README')}。`,
          )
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
        patternRef.current = pattern
        undoStackRef.current = []
        refreshCoverageWith(painter)
        setReady(true)

        // 就绪后在后台把其余脸谱的图片、以及下一张的 mask 也准备好
        preloadPatternImages(config.patterns)
        const neighbors = [patternIndex + 1, patternIndex - 1]
        for (const idx of neighbors) {
          const p = config.patterns[(idx + config.patterns.length) % config.patterns.length]
          if (p?.mask) warmMask(assetUrl(p.mask))
        }
      } catch (e) {
        if (seq !== loadSeqRef.current) return
        painterRef.current = null
        setLoadError(e instanceof Error ? e.message : String(e))
      }
    }
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, patternIndex, flushSave])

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

  // ready 之后补画一次线稿（切换/尺寸变化时保持同步）
  useEffect(() => {
    if (ready) drawLineLayer()
  }, [ready, drawLineLayer])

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
    if (!ready || !painter || !config || (e.pointerType === 'mouse' && e.button !== 0)) return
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
    applyDirty(
      painter.stroke(point.x, point.y, point.x, point.y, brushPx, hexToRgb(color.hex), regionId, strokePixelsRef.current),
    )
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
    applyDirty(
      painter.stroke(last.x, last.y, point.x, point.y, brushPx, hexToRgb(color.hex), regionId, strokePixelsRef.current),
    )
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
    const title = pattern.titleEn ? `${pattern.title} / ${pattern.titleEn}` : pattern.title
    if (!window.confirm(`清空「${title}」的所有涂色？\nClear all painting on "${title}"?\n\n此操作不可撤销。This cannot be undone.`)) return
    painter.clear()
    undoStackRef.current = []
    const canvas = paintCanvasRef.current
    canvas?.getContext('2d')?.clearRect(0, 0, painter.width, painter.height)
    void clearProgress(pattern.id)
    refreshCoverageWith(painter)
    showToast(bi('已清空当前图', 'Cleared'))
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
          showToast(bi('导出失败，请重试', 'Export failed, please try again'))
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
        showToast(bi('图片已下载，进度已保留', 'Downloaded — your progress is saved'))
      }, 'image/png')
    } catch {
      showToast(bi('导出失败，请重试', 'Export failed, please try again'))
    }
  }

  const currentPattern = config?.patterns[patternIndex]
  const currentTitle = currentPattern?.title ?? '—'
  const currentTitleEn = currentPattern?.titleEn ?? currentPattern?.title ?? '—'
  const allDone = ready && coverage.totalRegions > 0 && coverage.done === coverage.totalRegions
  // 已缓存的脸谱切换是瞬时的，就不显示"加载中"，避免闪一下
  const showSpinner = !ready && !loadError && !(currentPattern?.mask && isMaskReady(assetUrl(currentPattern.mask)))

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Bi zh="脸谱数字涂色" en="Face Painting by Numbers" />
        </div>
        <div className="meta">
          <span className="meta-zh">
            {currentTitle} · 完成 {coverage.done}/{coverage.totalRegions} 区 · {coverage.percent}%
          </span>
          <span className="meta-en">
            {currentTitleEn} · {coverage.done}/{coverage.totalRegions} regions · {coverage.percent}%
          </span>
        </div>
      </header>

      {configError && <div className="error-box banner">{configError}</div>}
      {!config && !configError && (
        <div className="loading banner">
          <Bi zh="正在加载配置…" en="Loading configuration…" />
        </div>
      )}

      {config && (
        <>
          <div className="colorbar" role="group" aria-label={bi('选择颜色', 'Choose a color')}>
            {config.colors.map((color, i) => (
              <button
                key={color.id}
                type="button"
                className={`swatch${i === selectedColor ? ' active' : ''}`}
                style={{ backgroundColor: color.hex }}
                aria-label={color.nameEn ? `${color.name} ${color.nameEn}` : color.name}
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
            {showSpinner && (
              <div className="overlay-box loading">
                <Bi zh="正在加载脸谱…" en="Loading pattern…" />
              </div>
            )}
            {allDone && (
              <div className="congrats">
                <Bi zh="全部完成！可以下载啦 🎉" en="All done — you can download now 🎉" />
              </div>
            )}
          </div>

          <div className="brush-row">
            <Bi zh="笔刷" en="Brush" inline />
            <input
              type="range"
              min={10}
              max={64}
              step={2}
              value={brushPx}
              onChange={(e) => setBrushPx(Number(e.target.value))}
              aria-label={bi('笔刷大小', 'Brush size')}
            />
          </div>

          <footer className="toolbar">
            <button type="button" onClick={() => switchPattern(-1)}>
              <ButtonBi zh="上一张" en="Prev" />
            </button>
            <button type="button" onClick={() => switchPattern(1)}>
              <ButtonBi zh="下一张" en="Next" />
            </button>
            <button type="button" onClick={handleUndo} disabled={!ready}>
              <ButtonBi zh="撤销" en="Undo" />
            </button>
            <button type="button" onClick={handleReset} disabled={!ready}>
              <ButtonBi zh="重置" en="Reset" />
            </button>
            <button type="button" className="primary" onClick={() => setShowDownload(true)} disabled={!ready}>
              <ButtonBi zh="下载" en="Download" />
            </button>
          </footer>
        </>
      )}

      {showDownload && (
        <DownloadDialog date={todayString()} onCancel={() => setShowDownload(false)} onConfirm={handleDownload} />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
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
      setError(bi('请先填写姓名', 'Please enter your name'))
      return
    }
    onConfirm(trimmed)
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal">
        <h2>
          <Bi zh="下载涂色图" en="Download your painting" />
        </h2>
        <label className="field">
          <span>
            <Bi zh="姓名" en="Name" inline /> <em>必填 Required</em>
          </span>
          <input
            autoFocus
            value={name}
            list="recent-names"
            placeholder="请输入姓名 / Enter your name"
            onChange={(e) => {
              setName(e.target.value)
              if (error) setError('')
            }}
          />
          <datalist id="recent-names">
            {recent.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </label>
        <label className="field">
          <span>
            <Bi zh="日期" en="Date" inline />
          </span>
          <input value={date} readOnly className="readonly" />
        </label>
        {error && <p className="field-error">{error}</p>}
        <p className="hint">
          <Bi
            zh="部分区域未完成也可以下载，进度会保留在本机。"
            en="You can download even if some areas are unfinished. Progress stays on this device."
          />
        </p>
        <div className="modal-actions">
          <button type="button" onClick={onCancel}>
            <ButtonBi zh="取消" en="Cancel" />
          </button>
          <button type="button" className="primary" onClick={submit}>
            <ButtonBi zh="下载 PNG" en="Download PNG" />
          </button>
        </div>
      </div>
    </div>
  )
}
