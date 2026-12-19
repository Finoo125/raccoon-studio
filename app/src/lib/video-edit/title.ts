import type { TitleFont, TitleSpec } from '@/types/movie'

/** A new title (Main board: Chakra Petch italic, white, a soft shadow, bottom-left inside the safe area). */
export const DEFAULT_TITLE: TitleSpec = { text: 'Title', font: 'display', size: 9, color: '#ffffff', edge: 'shadow', place: 'bottom-left' }
/** A new title's length and its fades, in seconds. */
export const TITLE_SEC = 3
export const TITLE_FADE_SEC = 0.5

/** The title-safe margin, a fraction of each side (the monitor's Safe area frame). */
export const TITLE_SAFE = 0.1
/** Line height as a multiple of the font size. */
const LINE = 1.2

/** The app's web fonts by title font: the CSS variable next/font sets on <html>, and the face used. */
export const TITLE_FONTS: Record<TitleFont, { cssVar: string; style: 'italic' | 'normal'; weight: number; fallback: string }> = {
  display: { cssVar: '--font-display', style: 'italic', weight: 700, fallback: 'sans-serif' },
  body: { cssVar: '--font-body', style: 'normal', weight: 700, fallback: 'sans-serif' },
  mono: { cssVar: '--font-jetbrains-mono', style: 'normal', weight: 600, fallback: 'monospace' },
}

/** The canvas `font` for a title font at a size; `family` is the font's CSS family list. */
export const titleFontCss = (font: TitleFont, px: number, family: string): string =>
  `${TITLE_FONTS[font].style} ${TITLE_FONTS[font].weight} ${px}px ${family}`

/** How far a title's edge reaches past its letters, in px (the shadow's blur and drop, the outline's half width). */
export const edgeReach = (spec: TitleSpec, px: number): number =>
  spec.edge === 'shadow' ? Math.ceil(px * 0.8) : spec.edge === 'outline' ? Math.ceil(px * 0.06) + 1 : 2

export interface TitleLayout {
  /** Font size in px, shrunk so the widest line fits the safe width. */
  px: number
  lines: string[]
  lineHeight: number
  /** The text anchor: x by `align`, y = the top of the first line. */
  x: number
  y: number
  align: CanvasTextAlign
  /** The pixels the title can touch (letters + edge + its box), whole pixels inside the frame: the export's PNG. */
  box: { x: number; y: number; w: number; h: number }
  /** The text block (the widest line × the lines), in frame pixels: what is dragged, what the box surrounds. */
  block: { x: number; y: number; w: number; h: number }
  /** How far the box behind reaches past the block (0 without one). */
  boxPad: number
}

/**
 * Where a title goes in a w×h frame (spec §4.3): pure, so the preview and the export's PNG share it. `measure` is the
 * width of a line at a font size (the canvas's `measureText`); widths scale with the size, so one shrink fits it.
 */
export function titleLayout(spec: TitleSpec, w: number, h: number, measure: (text: string, px: number) => number): TitleLayout {
  const lines = spec.text.split('\n')
  const safeW = w * (1 - 2 * TITLE_SAFE)
  const px0 = (spec.size / 100) * h
  const widest0 = Math.max(0, ...lines.map((l) => measure(l, px0)))
  // Shrunk to the safe width, and to the safe height for many lines.
  const safeH = h * (1 - 2 * TITLE_SAFE)
  const px = Math.min(widest0 > safeW ? (px0 * safeW) / widest0 : px0, safeH / (LINE * lines.length))
  const widest = (widest0 * px) / px0
  const lineHeight = px * LINE
  const blockH = lineHeight * lines.length
  const [row, col] = spec.place === 'middle' ? ['middle', 'middle']
    : spec.place.includes('-') ? spec.place.split('-')
      : spec.place === 'top' || spec.place === 'bottom' ? [spec.place, 'middle'] : ['middle', spec.place]
  const align: CanvasTextAlign = col === 'left' ? 'left' : col === 'right' ? 'right' : 'center'
  const boxPad = spec.box ? Math.ceil(px * 0.3) : 0
  let x = col === 'left' ? w * TITLE_SAFE : col === 'right' ? w * (1 - TITLE_SAFE) : w / 2
  let y = row === 'top' ? h * TITLE_SAFE : row === 'bottom' ? h * (1 - TITLE_SAFE) - blockH : (h - blockH) / 2
  let left = align === 'left' ? x : align === 'right' ? x - widest : x - widest / 2
  if (spec.at) {
    // Placed by hand: the block's top-left, kept inside the frame (with its box) whatever the shape.
    const clamp = (v: number, hi: number) => Math.min(Math.max(v, boxPad), Math.max(boxPad, hi - boxPad))
    left = clamp(spec.at.x * w, w - widest)
    y = clamp(spec.at.y * h, h - blockH)
    x = align === 'left' ? left : align === 'right' ? left + widest : left + widest / 2
  }
  // Advance widths leave out what a letter leans or reaches past them (Chakra Petch italic, accents): room for it.
  const pad = Math.max(edgeReach(spec, px) + Math.ceil(px * 0.25), boxPad)
  // Even: ffmpeg's overlay on 4:2:0 video rounds the position down to even pixels (an odd corner moved the title a pixel).
  const even = (v: number) => Math.max(0, Math.floor(v / 2) * 2)
  const x0 = even(left - pad)
  const y0 = even(y - pad)
  const x1 = Math.min(w, Math.ceil(left + widest + pad))
  const y1 = Math.min(h, Math.ceil(y + blockH + pad))
  return {
    px, lines, lineHeight, x, y, align,
    box: { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) },
    block: { x: left, y, w: widest, h: blockH },
    boxPad,
  }
}
