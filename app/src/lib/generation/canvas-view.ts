import type { Pad } from '@/lib/workflows/edit-tasks'

/** Zoom and pan for the Edit Image canvas: the picture's top-left in stage pixels, and its scale. */
export interface View {
  scale: number
  x: number
  y: number
}

export const MIN_SCALE = 0.1
export const MAX_SCALE = 8
export const ZOOM_STEP = 1.25

/** Centred and whole inside the stage, never above 100 % — and below MIN_SCALE when a huge picture needs it. */
export function fitView(img: { w: number; h: number }, stage: { w: number; h: number }, pad = 24): View {
  const scale = Math.max(0.001, Math.min((stage.w - 2 * pad) / img.w, (stage.h - 2 * pad) / img.h, 1))
  return { scale, x: (stage.w - img.w * scale) / 2, y: (stage.h - img.h * scale) / 2 }
}

/** The stage point under the cursor stays on the same picture pixel. */
export function zoomAt(v: View, factor: number, point: { x: number; y: number }): View {
  // A Fit below MIN_SCALE is a floor of its own: zooming out from it never jumps the picture up.
  const scale = Math.min(MAX_SCALE, Math.max(Math.min(MIN_SCALE, v.scale), v.scale * factor))
  const k = scale / v.scale
  return { scale, x: point.x - (point.x - v.x) * k, y: point.y - (point.y - v.y) * k }
}

export function zoomCentered(v: View, scale: number, stage: { w: number; h: number }): View {
  return zoomAt(v, scale / v.scale, { x: stage.w / 2, y: stage.h / 2 })
}

export function pan(v: View, dx: number, dy: number): View {
  return { ...v, x: v.x + dx, y: v.y + dy }
}

/** One wheel event's zoom, at most 2× either way (a mouse wheel's 100-px notch ≈ 16 %). */
export function wheelFactor(deltaY: number): number {
  return Math.min(2, Math.max(0.5, Math.exp(-deltaY * 0.0015)))
}

/**
 * Where picture 1 sits inside an Expand / New shape result, as fractions of the result: Before / After lays the
 * Before picture there instead of stretching it over the whole frame (3b review #2).
 */
export function beforeBox(pad: Pad, parent: { w: number; h: number }): { left: number; top: number; width: number; height: number } {
  const w = parent.w + pad.left + pad.right, h = parent.h + pad.top + pad.bottom
  return { left: pad.left / w, top: pad.top / h, width: parent.w / w, height: parent.h / h }
}
