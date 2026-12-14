export interface ColorDef {
  id: string
  name: string
  /** 英文名，仅用于无障碍朗读；不显示在色块上 */
  nameEn?: string
  hex: string
}

export interface PatternDef {
  id: string
  title: string
  /** 英文标题，用于双语显示；缺省时沿用 title */
  titleEn?: string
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
