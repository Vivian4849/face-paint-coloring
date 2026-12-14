#!/usr/bin/env node
/**
 * generate-mask.mjs —— mask 缺失时的「候选」生成脚本（fallback）
 *
 * 原理：把线稿二值化，识别被黑色线条封闭的白色连通区域，
 * 每个封闭区域分配一个唯一纯色，输出透明背景、无抗锯齿的 region mask。
 *
 * 用法：
 *   node scripts/generate-mask.mjs <线稿.png> <输出mask.png> [--threshold=160] [--min-area=200]
 *
 * ⚠️ 重要：这是自动候选，复杂脸谱（线条缺口、数字笔画、装饰性细线）必须人工修正。
 * 自动识别结果不能作为正式验收依据。详见 README「mask 制作规范」。
 */
import fs from 'node:fs'
import path from 'node:path'
import { PNG } from 'pngjs'

const args = process.argv.slice(2)
const positional = args.filter((a) => !a.startsWith('--'))
const opt = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`))
  return hit ? Number(hit.split('=')[1]) : fallback
}

if (positional.length < 2) {
  console.error('用法: node scripts/generate-mask.mjs <线稿.png> <输出mask.png> [--threshold=160] [--min-area=200]')
  process.exit(1)
}

const [, inputPath, outputPath] = positional
const threshold = opt('threshold', 160)
const minArea = opt('min-area', 200)

const png = PNG.sync.read(fs.readFileSync(inputPath))
const { width, height, data } = png

// 1) 二值化：深色线条 = 墙；浅色 = 候选区域
const isWall = new Uint8Array(width * height)
for (let i = 0; i < width * height; i++) {
  const p = i * 4
  const gray = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
  isWall[i] = gray < threshold ? 1 : 0
}

// 2) 连通域标记（8 邻域，迭代 flood fill）
const labels = new Uint32Array(width * height)
const areas = []
let nextId = 0
const queue = new Int32Array(width * height)

for (let start = 0; start < width * height; start++) {
  if (isWall[start] || labels[start] !== 0) continue
  nextId++
  let head = 0
  let tail = 0
  queue[tail++] = start
  labels[start] = nextId
  let area = 0
  let touchesEdge = false

  while (head < tail) {
    const cur = queue[head++]
    area++
    const cx = cur % width
    const cy = (cur / width) | 0
    if (cx === 0 || cy === 0 || cx === width - 1 || cy === height - 1) touchesEdge = true
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue
        const nx = cx + dx
        const ny = cy + dy
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
        const ni = ny * width + nx
        if (isWall[ni] || labels[ni] !== 0) continue
        labels[ni] = nextId
        queue[tail++] = ni
      }
    }
  }
  // 接触边缘的是画布外部背景，不算区域；面积过小的是噪点
  if (touchesEdge || area < minArea) {
    for (let i = 0; i < width * height; i++) if (labels[i] === nextId) labels[i] = 0
  } else {
    areas.push(area)
  }
}

// 3) 输出 mask：区域用唯一纯色，其余透明
const out = new PNG({ width, height })
out.data.fill(0)
for (let i = 0; i < width * height; i++) {
  const id = labels[i]
  if (id === 0) continue
  const p = i * 4
  // 73 与 256 互质，id 1..255 的红色分量互不相同 → 颜色唯一
  const regionIndex = areas.length > 0 ? id : id
  out.data[p] = (regionIndex * 73) % 256 || 1
  out.data[p + 1] = (regionIndex * 151) % 256
  out.data[p + 2] = (regionIndex * 199) % 256
  out.data[p + 3] = 255
}

fs.mkdirSync(path.dirname(outputPath), { recursive: true })
fs.writeFileSync(outputPath, PNG.sync.write(out))

const regionIds = [...new Set(labels.filter((v) => v > 0))]
console.log(`候选 mask 已生成: ${outputPath}`)
console.log(`识别到封闭区域数: ${regionIds.length}`)
console.log('各区域像素数:', regionIds.map((id) => labels.reduce((n, v) => n + (v === id ? 1 : 0), 0)).join(', '))
console.log('⚠️ 请人工检查：线条缺口、数字笔画、装饰线都会影响结果。自动识别不作为正式验收依据。')
