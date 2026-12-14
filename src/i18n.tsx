import type { ReactNode } from 'react'

/**
 * 中英双语文本。默认上下两行（英文小一号、颜色浅一点），
 * inline 时为同一行「中文 English」，用于标签这类空间很窄的位置。
 */
export function Bi({ zh, en, inline = false }: { zh: ReactNode; en: ReactNode; inline?: boolean }) {
  return (
    <span className={inline ? 'bi bi-inline' : 'bi'}>
      <span className="bi-zh">{zh}</span>
      <span className="bi-en">{en}</span>
    </span>
  )
}

/** 按钮里用：两行，居中 */
export function ButtonBi({ zh, en }: { zh: string; en: string }) {
  return (
    <span className="bi bi-center">
      <span className="bi-zh">{zh}</span>
      <span className="bi-en">{en}</span>
    </span>
  )
}

/** 用于提示条 / 报错这类纯字符串场景 */
export function bi(zh: string, en: string): string {
  return `${zh} / ${en}`
}
