import { TYPING, type KeyLike } from './canvas-keys'
import type { GenerationParams } from '@/types/workflow'
import { EDIT_GROW_CHOICES, EDIT_GROW_DEFAULT, EDIT_SOFT_CHOICES, EDIT_SOFT_DEFAULT } from '@/lib/workflows/edit-area'

/** A rectangle in picture pixels. */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** The bounds of every pixel with any alpha in an RGBA buffer, or null when nothing is painted. */
export function maskBounds(alpha: Uint8ClampedArray, w: number, h: number): Box | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (alpha[(y * w + x) * 4 + 3] === 0) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/**
 * The crop an area edit renders: the mark plus context (25 % of its longer side,
 * at least `min` px each way), clamped to the picture (spec 2026-11-24 part 2).
 */
/** Every pixel is marked (Invert on an empty mark): the edit is a whole-picture one, at the model's size. */
export function markCoversAll(alpha: Uint8ClampedArray): boolean {
  for (let i = 3; i < alpha.length; i += 4) if (alpha[i] === 0) return false
  return true
}

export function contextBox(bounds: Box, img: { w: number; h: number }, margin = 0.25, min = 192): Box {
  const pad = Math.max(min, Math.round(Math.max(bounds.w, bounds.h) * margin))
  const x = Math.max(0, bounds.x - pad)
  const y = Math.max(0, bounds.y - pad)
  const right = Math.min(img.w, bounds.x + bounds.w + pad)
  const bottom = Math.min(img.h, bounds.y + bounds.h + pad)
  return { x, y, w: right - x, h: bottom - y }
}

/** The mask layer's paint colour (MaskBrush's magenta), so a selected area looks like a painted one. */
export const MASK_PAINT = [236, 72, 153] as const

/** A white-on-black mask image (SAM's answer) → brush paint whose alpha is the mask. */
export function maskToPaint(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length)
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = MASK_PAINT[0]
    out[i + 1] = MASK_PAINT[1]
    out[i + 2] = MASK_PAINT[2]
    out[i + 3] = rgba[i]
  }
  return out
}

/** Ctrl/Cmd+Z undoes a mask change, Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redoes it — never while typing or behind a dialog. */
export function maskUndoKey(e: KeyLike, modalOpen: boolean): 'undo' | 'redo' | null {
  if (modalOpen || !(e.ctrlKey || e.metaKey) || e.altKey) return null
  const t = e.target
  if (t?.editable || (t?.tagName && TYPING.has(t.tagName))) return null
  const key = e.key.toLowerCase()
  if (key === 'y' || (key === 'z' && e.shiftKey)) return 'redo'
  return key === 'z' ? 'undo' : null
}

const nearest = (choices: number[], v: number) => choices.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a))

/**
 * A prefilled area edit's mark (Regenerate, Recent's reuse — spec part 2: "an area edit reruns on the
 * same area"), when picture 1 is still the picture it was made on; Grow and Soft edge snap to the menus.
 */
export function restorableMark(
  p: Pick<GenerationParams, 'qwenReferences' | 'editFrom' | 'editWhere' | 'editMask' | 'editGrow' | 'editSoft' | 'editChip'>,
): { image: string; mask: string; grow: number; soft: number } | null {
  const image = p.qwenReferences?.[0]
  if (p.editWhere !== 'area' || !p.editMask || p.editChip || !image || p.editFrom !== image) return null
  return {
    image, mask: p.editMask,
    grow: nearest(EDIT_GROW_CHOICES, p.editGrow ?? EDIT_GROW_DEFAULT),
    soft: nearest(EDIT_SOFT_CHOICES, p.editSoft ?? EDIT_SOFT_DEFAULT),
  }
}
