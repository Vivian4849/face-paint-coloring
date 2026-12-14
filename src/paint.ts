import type { Coverage } from './types'

export interface MaskInfo {
  width: number
  height: number
  /** 每个像素所属区域：0 = 不可涂（背景/线条/眼白），1..N = 区域编号（上限 254） */
  regionMap: Uint8Array
  /** totals[regionId] = 该区域总像素数，totals[0] 未使用 */
  totals: number[]
}

export interface DirtyRect {
  x0: number
  y0: number
  x1: number
  y1: number
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      // decode() 让解码也在 Promise 内完成，避免首次 drawImage 时卡住一帧（iOS 尤其明显）
      img.decode().then(
        () => resolve(img),
        () => resolve(img),
      )
    }
    // 中英双语：错误信息会直接显示在页面上
    img.onerror = () => reject(new Error(`图片加载失败 Image failed to load: ${src}`))
    img.src = src
  })
}

/**
 * 从 mask PNG 建立 regionId 映射。
 * 约定：mask 中不透明且非纯黑的颜色各代表一个区域；相同 RGB 视为同一区域。
 * 透明像素与纯黑像素视为「不可涂」。因此 mask 必须无抗锯齿、无 JPEG 压缩。
 */
export function parseMask(img: HTMLImageElement): MaskInfo {
  const width = img.naturalWidth
  const height = img.naturalHeight
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('无法创建 mask 解析画布 Cannot create canvas for mask')
  ctx.drawImage(img, 0, 0)
  const data = ctx.getImageData(0, 0, width, height).data

  // 用 Uint8Array 存区域号：内存减半，手机上百张 mask 也不吃内存（区域数上限 254）
  const regionMap = new Uint8Array(width * height)
  const totals: number[] = [0]
  const colorToId = new Map<number, number>()
  const MAX_REGIONS = 254

  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    if (data[p + 3] < 128) continue
    const r = data[p]
    const g = data[p + 1]
    const b = data[p + 2]
    const key = (r << 16) | (g << 8) | b
    if (key === 0) continue
    let id = colorToId.get(key)
    if (id === undefined) {
      if (totals.length > MAX_REGIONS) {
        throw new Error(`mask 区域数超过 ${MAX_REGIONS}，请减少数字区域或拆成多张脸谱 Too many regions in mask`)
      }
      id = totals.length
      colorToId.set(key, id)
      totals.push(0)
    }
    regionMap[i] = id
    totals[id]++
  }

  return { width, height, regionMap, totals }
}

export function hexToRgb(hex: string): [number, number, number] {
  const raw = hex.replace('#', '').trim()
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw
  const n = parseInt(full, 16)
  if (Number.isNaN(n)) return [0, 0, 0]
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** 常驻内存的涂色引擎：只在笔刷覆盖的小矩形内读写像素，不做全图扫描。 */
export class Painter {
  readonly width: number
  readonly height: number
  readonly regionMap: Uint8Array
  readonly totals: number[]
  readonly imageData: ImageData
  readonly painted: number[]

  constructor(mask: MaskInfo) {
    this.width = mask.width
    this.height = mask.height
    this.regionMap = mask.regionMap
    this.totals = mask.totals
    this.imageData = new ImageData(this.width, this.height)
    this.painted = new Array<number>(this.totals.length).fill(0)
  }

  regionAt(x: number, y: number): number {
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return 0
    return this.regionMap[iy * this.width + ix]
  }

  private stamp(
    cx: number,
    cy: number,
    radius: number,
    rgb: [number, number, number],
    regionId: number,
    newPixels: number[],
    dirty: DirtyRect,
  ): void {
    const r2 = radius * radius
    const x0 = Math.max(0, Math.floor(cx - radius))
    const x1 = Math.min(this.width - 1, Math.ceil(cx + radius))
    const y0 = Math.max(0, Math.floor(cy - radius))
    const y1 = Math.min(this.height - 1, Math.ceil(cy + radius))
    const data = this.imageData.data

    for (let y = y0; y <= y1; y++) {
      const dy = y - cy
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx
        const d2 = dx * dx + dy * dy
        if (d2 > r2) continue
        const idx = y * this.width + x
        if (this.regionMap[idx] !== regionId) continue
        const p = idx * 4
        const oldAlpha = data[p + 3]
        if (oldAlpha === 0) {
          this.painted[regionId]++
          newPixels.push(idx)
        }
        const edge = radius - Math.sqrt(d2)
        const newAlpha = edge >= 1 ? 255 : Math.max(0, Math.round(255 * edge))
        data[p] = rgb[0]
        data[p + 1] = rgb[1]
        data[p + 2] = rgb[2]
        data[p + 3] = Math.max(oldAlpha, newAlpha)
      }
    }

    if (x0 <= x1 && y0 <= y1) {
      dirty.x0 = Math.min(dirty.x0, x0)
      dirty.y0 = Math.min(dirty.y0, y0)
      dirty.x1 = Math.max(dirty.x1, x1)
      dirty.y1 = Math.max(dirty.y1, y1)
    }
  }

  /** 在两点之间连续落笔，快速滑动也不会断线；只涂 regionId 指定的区域。 */
  stroke(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    rgb: [number, number, number],
    regionId: number,
    newPixels: number[],
  ): DirtyRect | null {
    const dirty: DirtyRect = { x0: this.width, y0: this.height, x1: -1, y1: -1 }
    const dist = Math.hypot(x1 - x0, y1 - y0)
    const step = Math.max(1, radius * 0.34)
    const count = Math.max(1, Math.ceil(dist / step))
    for (let i = 0; i <= count; i++) {
      const t = i / count
      this.stamp(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius, rgb, regionId, newPixels, dirty)
    }
    return dirty.x1 < 0 ? null : dirty
  }

  /** 撤销一笔：把该笔新增的像素清回透明。 */
  undo(newPixels: number[]): void {
    const data = this.imageData.data
    for (const idx of newPixels) {
      const regionId = this.regionMap[idx]
      if (regionId > 0 && this.painted[regionId] > 0) this.painted[regionId]--
      const p = idx * 4
      data[p] = 0
      data[p + 1] = 0
      data[p + 2] = 0
      data[p + 3] = 0
    }
  }

  clear(): void {
    this.imageData.data.fill(0)
    this.painted.fill(0)
  }

  /** 从已保存的 PNG 恢复涂色层；全图扫描只在恢复时发生一次。 */
  async restore(dataUrl: string): Promise<void> {
    const img = await loadImage(dataUrl)
    const canvas = document.createElement('canvas')
    canvas.width = this.width
    canvas.height = this.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    ctx.drawImage(img, 0, 0, this.width, this.height)
    const restored = ctx.getImageData(0, 0, this.width, this.height).data
    this.imageData.data.set(restored)
    this.painted.fill(0)
    for (let i = 0; i < this.width * this.height; i++) {
      if (restored[i * 4 + 3] > 0) {
        const regionId = this.regionMap[i]
        if (regionId > 0) this.painted[regionId]++
      }
    }
  }

  getCoverage(threshold: number): Coverage {
    let painted = 0
    let total = 0
    let done = 0
    const perRegion: boolean[] = [false]
    for (let id = 1; id < this.totals.length; id++) {
      const t = this.totals[id]
      total += t
      painted += this.painted[id]
      const ok = t > 0 && this.painted[id] / t >= threshold
      perRegion.push(ok)
      if (ok) done++
    }
    return {
      done,
      totalRegions: this.totals.length - 1,
      percent: total === 0 ? 0 : Math.round((painted / total) * 100),
      perRegion,
    }
  }

  get paintedCounts(): number[] {
    return this.painted.slice()
  }
}
