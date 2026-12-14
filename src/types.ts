export interface ColorDef {
  id: string
  name: string
  hex: string
}

export interface PatternDef {
  id: string
  title: string
  lineArt: string
  mask?: string
  overlay?: string
}

export interface AppConfig {
  completionThreshold: number
  brushSize?: number
  colors: ColorDef[]
  patterns: PatternDef[]
}

export interface Coverage {
  done: number
  totalRegions: number
  percent: number
  perRegion: boolean[]
}
