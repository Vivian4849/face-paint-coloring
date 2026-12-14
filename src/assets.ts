import { loadImage, parseMask, type MaskInfo } from './paint'
import type { PatternDef } from './types'

/** 把 config.json 里的相对路径解析成当前部署位置下的真实地址（支持 GitHub Pages 子路径） */
export function assetUrl(path: string): string {
  const base = new URL(import.meta.env.BASE_URL, window.location.href)
  return new URL(path, base).href
}

/** 已下载（且已解码）的图片：同一个 URL 只加载一次 */
const imageCache = new Map<string, Promise<HTMLImageElement>>()
/** 已解析好的 mask：切回看过的脸谱不再重新解析 */
const maskCache = new Map<string, Promise<MaskInfo>>()

/** 最多缓存几张 mask。每张 1536×1536 的 mask 约占 2.4MB，缓存太多会挤爆手机内存 */
const MAX_CACHED_MASKS = 3

export function getImage(url: string): Promise<HTMLImageElement> {
  const hit = imageCache.get(url)
  if (hit) return hit
  const task = loadImage(url)
  imageCache.set(url, task)
  // 失败的不留缓存，下次还能重试
  task.catch(() => imageCache.delete(url))
  return task
}

export function getMask(url: string): Promise<MaskInfo> {
  const hit = maskCache.get(url)
  if (hit) {
    // 命中即视为最近使用：LRU 里挪到末尾
    maskCache.delete(url)
    maskCache.set(url, hit)
    return hit
  }
  const task = getImage(url).then(parseMask)
  task.catch(() => maskCache.delete(url))
  maskCache.set(url, task)
  trimMaskCache()
  return task
}

function trimMaskCache() {
  while (maskCache.size > MAX_CACHED_MASKS) {
    const oldest = maskCache.keys().next().value
    if (oldest === undefined) break
    maskCache.delete(oldest)
  }
}

/** mask 是否已经解析好了（用于判断切换时要不要显示"加载中"） */
export function isMaskReady(url: string): boolean {
  return maskCache.has(url)
}

/** 空闲时预热下一张的 mask，让"上一张/下一张"点下去就出来 */
export function warmMask(url: string): void {
  if (maskCache.has(url)) return
  const run = () => {
    void getMask(url).catch(() => {
      /* 预热失败不影响正常流程，真正切换时会再次报错 */
    })
  }
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number })
    .requestIdleCallback
  if (typeof ric === 'function') ric(run, { timeout: 3000 })
  else window.setTimeout(run, 600)
}

/** 后台预加载所有脸谱的图片，学生翻页时就不用等 */
export function preloadPatternImages(patterns: PatternDef[]): void {
  for (const p of patterns) {
    void getImage(assetUrl(p.lineArt)).catch(() => {})
    if (p.mask) void getImage(assetUrl(p.mask)).catch(() => {})
    if (p.overlay) void getImage(assetUrl(p.overlay)).catch(() => {})
  }
}
