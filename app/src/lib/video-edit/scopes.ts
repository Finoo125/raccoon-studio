import { computeHistogram, type Histogram } from '@/lib/photo-edit/histogram'
import { layersAt, pictureBox, type RenderPlan } from './plan'

/**
 * The Colour workspace's scopes (spec §4.1), from the preview canvas at a reduced size: luma waveform, RGB parade,
 * histogram, vectorscope (BT.709 Cb/Cr), and how much is clipped or crushed.
 */

/**
 * What the scopes read at `frame`, in output pixels: the picture of the clip on screen there (a fit clip's box, its
 * turn included; never its bars, which would read as crushed shadows), else the whole frame. Both monitors use it.
 */
export function scopeBox(plan: RenderPlan, frame: number): { x: number; y: number; w: number; h: number } {
  const v = layersAt(plan, frame).a?.v
  if (!v || v.frame !== 'fit') return { x: 0, y: 0, w: plan.width, h: plan.height }
  const b = pictureBox(v, frame - v.startFrame, plan.width, plan.height)
  return { x: b.ox, y: b.oy, w: b.dw, h: b.dh }
}

export const SCOPE_COLS = 256
export const VECTOR_N = 128

export interface ScopeData {
  /** `[level * SCOPE_COLS + column]`: how many pixels of that picture column have that luma (0..255). */
  waveform: Uint16Array
  /** The same per channel (R, G, B). */
  parade: [Uint16Array, Uint16Array, Uint16Array]
  histogram: Histogram
  /** `[y * VECTOR_N + x]`: x = Cb (left −0.5 … right +0.5), y = Cr (top +0.5 … bottom −0.5). */
  /** Uint32: a 9:16 frame read at 320 px across is 129,600 pixels, more than a Uint16 bin holds. */
  vector: Uint32Array
  /** Percent of pixels with a channel at 255. */
  clippedPct: number
  /** Percent of pixels with every channel at 2 or less. */
  crushedPct: number
}

export function scopeData(rgba: Uint8Array, w: number, h: number): ScopeData {
  const waveform = new Uint16Array(256 * SCOPE_COLS)
  const parade = [new Uint16Array(256 * SCOPE_COLS), new Uint16Array(256 * SCOPE_COLS), new Uint16Array(256 * SCOPE_COLS)] as ScopeData['parade']
  const vector = new Uint32Array(VECTOR_N * VECTOR_N)
  let clipped = 0, crushed = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2]
      const col = Math.floor((x * SCOPE_COLS) / w)
      const yl = 0.2126 * r + 0.7152 * g + 0.0722 * b
      waveform[Math.round(yl) * SCOPE_COLS + col]++
      parade[0][r * SCOPE_COLS + col]++
      parade[1][g * SCOPE_COLS + col]++
      parade[2][b * SCOPE_COLS + col]++
      const cb = (b - yl) / 255 / 1.8556, cr = (r - yl) / 255 / 1.5748
      const vx = Math.round((cb + 0.5) * (VECTOR_N - 1)), vy = Math.round((0.5 - cr) * (VECTOR_N - 1))
      vector[vy * VECTOR_N + vx]++
      if (r === 255 || g === 255 || b === 255) clipped++
      if (r <= 2 && g <= 2 && b <= 2) crushed++
    }
  }
  const n = w * h || 1
  return {
    waveform, parade, vector,
    histogram: computeHistogram({ data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length), width: w, height: h }),
    clippedPct: (100 * clipped) / n,
    crushedPct: (100 * crushed) / n,
  }
}

/**
 * Every `step`-th pixel of an RGBA frame (at most `maxW` across), within `region` when given: the scopes read the
 * picture, not the bars around it (black bars would read as crushed shadows).
 */
export function downsample(rgba: Uint8Array, w: number, h: number, maxW = 320, region?: { x: number; y: number; w: number; h: number }): { data: Uint8Array; w: number; h: number } {
  const r = region
    ? { x: Math.max(0, Math.round(region.x)), y: Math.max(0, Math.round(region.y)), w: Math.max(1, Math.min(w - Math.round(region.x), Math.round(region.w))), h: Math.max(1, Math.min(h - Math.round(region.y), Math.round(region.h))) }
    : { x: 0, y: 0, w, h }
  const step = Math.max(1, Math.ceil(r.w / maxW))
  if (step === 1 && !region) return { data: rgba, w, h }
  const dw = Math.floor(r.w / step), dh = Math.floor(r.h / step)
  const data = new Uint8Array(dw * dh * 4)
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    const at = ((r.y + y * step) * w + r.x + x * step) * 4
    data.set(rgba.subarray(at, at + 4), (y * dw + x) * 4)
  }
  return { data, w: dw, h: dh }
}
