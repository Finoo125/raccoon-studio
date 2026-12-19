import type { TitleFont, TitleSpec } from '@/types/movie'
import type { RenderPlan } from '@/lib/video-edit/plan'
import type { TitleImage } from '@/lib/video-edit/export-request'
import { TITLE_FONTS, titleFontCss, titleLayout, type TitleLayout } from '@/lib/video-edit/title'

/**
 * Titles drawn by the browser (spec §4.3): one function for the preview and the export's PNGs, so both show the same
 * letters. Fonts are the app's own (next/font sets their family on <html> as a CSS variable).
 */

/** A title font's CSS family list, as next/font named it. */
export function titleFamily(font: TitleFont): string {
  const f = TITLE_FONTS[font]
  const v = getComputedStyle(document.documentElement).getPropertyValue(f.cssVar).trim()
  return v || f.fallback
}

/** Wait until every font these titles use is loaded: a title drawn before would show (and export) a fallback font. */
export async function loadTitleFonts(specs: TitleSpec[]): Promise<void> {
  const fonts = [...new Set(specs.map((s) => s.font))]
  await Promise.all(fonts.map((f) => document.fonts.load(titleFontCss(f, 32, titleFamily(f)))))
}

/** Where a title goes in a w×h frame, measured with this canvas. */
export function layoutOn(ctx: CanvasRenderingContext2D, spec: TitleSpec, w: number, h: number): TitleLayout {
  const family = titleFamily(spec.font)
  return titleLayout(spec, w, h, (text, px) => {
    ctx.font = titleFontCss(spec.font, px, family)
    return ctx.measureText(text).width
  })
}

/**
 * Draw a title onto a canvas that shows the w×h frame from `origin` (0,0 for a whole frame; a box's corner for a PNG of
 * just the box). Returns the layout. The caller loads the fonts first (`loadTitleFonts`).
 */
export function drawTitle(ctx: CanvasRenderingContext2D, spec: TitleSpec, w: number, h: number, origin = { x: 0, y: 0 }): TitleLayout {
  const L = layoutOn(ctx, spec, w, h)
  ctx.save()
  ctx.translate(-origin.x, -origin.y)
  if (spec.box) {
    // The box first, behind the letters, without their shadow.
    ctx.globalAlpha = Math.min(1, Math.max(0, spec.box.opacity))
    ctx.fillStyle = spec.box.color
    ctx.fillRect(L.block.x - L.boxPad, L.block.y - L.boxPad, L.block.w + 2 * L.boxPad, L.block.h + 2 * L.boxPad)
    ctx.globalAlpha = 1
  }
  ctx.font = titleFontCss(spec.font, L.px, titleFamily(spec.font))
  ctx.textAlign = L.align
  ctx.textBaseline = 'top'
  ctx.fillStyle = spec.color
  if (spec.edge === 'shadow') {
    // The Main board's title: a soft dark shadow, a little below the letters.
    ctx.shadowColor = 'rgba(0,0,0,0.6)'
    ctx.shadowBlur = L.px * 0.35
    ctx.shadowOffsetY = L.px * 0.05
  }
  if (spec.edge === 'outline') {
    ctx.lineJoin = 'round'
    ctx.lineWidth = L.px * 0.08
    ctx.strokeStyle = '#000000'
  }
  L.lines.forEach((line, i) => {
    const y = L.y + i * L.lineHeight + (L.lineHeight - L.px) / 2
    if (spec.edge === 'outline') ctx.strokeText(line, L.x, y)
    ctx.fillText(line, L.x, y)
  })
  ctx.restore()
  return L
}

/** The plan's titles as the export wants them: a PNG of each title's box at w×h, and where the box sits. */
export async function titlePngs(plan: RenderPlan, w: number, h: number): Promise<TitleImage[]> {
  const titles = plan.titles ?? []
  if (titles.length === 0) return []
  await loadTitleFonts(titles.map((t) => t.spec))
  const measureCanvas = document.createElement('canvas')
  const measure = measureCanvas.getContext('2d')!
  return titles.map((t) => {
    const { box } = layoutOn(measure, t.spec, w, h)
    const canvas = document.createElement('canvas')
    canvas.width = box.w
    canvas.height = box.h
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, box.w, box.h)
    drawTitle(ctx, t.spec, w, h, box)
    return { clipId: t.clipId, x: box.x, y: box.y, png: canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '') }
  })
}
