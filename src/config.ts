import { assetUrl } from './assets'
import type { AppConfig } from './types'

let configTask: Promise<AppConfig> | null = null

async function fetchConfig(): Promise<AppConfig> {
  // no-cache：管理员推送到 GitHub 后尽快看到新配置，而不是吃浏览器旧缓存
  const res = await fetch(assetUrl('config.json'), { cache: 'no-cache' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = (await res.json()) as AppConfig
  if (!data || !Array.isArray(data.colors) || !Array.isArray(data.patterns) || data.patterns.length === 0) {
    throw new Error('colors / patterns 字段缺失或为空')
  }
  return data
}

/**
 * 读取 config.json。首次调用即发请求；多处调用共用同一个请求，
 * 所以在应用启动的第一行就可以先把它催起来（见 main.tsx）。
 */
export function loadConfig(): Promise<AppConfig> {
  if (!configTask) {
    configTask = fetchConfig()
    // 失败后允许重试
    configTask.catch(() => {
      configTask = null
    })
  }
  return configTask
}
