import type { ClipGrade } from '@/types/movie'
import { effectiveAdjustments } from './grade'

/**
 * The effects that read neighbouring pixels or the pixel's position, so they cannot live in the colour table (spec
 * §4.1): texture and clarity before it, vignette and sharpening after it, grain last. Both renderers read these
 * numbers from the render plan.
 *
 * Radii are the Photo Editor's (texture 2, clarity 6, sharpening 1 px) read at 1080 lines, so a look holds at any size.
 */

export interface Spatial {
  texture: { r: number; a: number }
  clarity: { r: number; a: number }
  sharpen: { r: number; a: number }
  /** −1..1: the Photo Editor's `1 − v·d²` (negative brightens the edges). */
  vignette: number
  /** 0..1 */
  grain: number
}

export const NO_SPATIAL: Spatial = { texture: { r: 1, a: 0 }, clarity: { r: 1, a: 0 }, sharpen: { r: 1, a: 0 }, vignette: 0, grain: 0 }

export const spatialRadius =(r0: number, pictureH: number): number => Math.max(1, Math.round((r0 * pictureH) / 1080))

const r6 = (x: number) => Number(x.toFixed(6))

export function spatialOf(g: ClipGrade, box: { w: number; h: number }): Spatial {
  const adj = effectiveAdjustments(g)
  return {
    texture: { r: spatialRadius(2, box.h), a: r6((adj.texture / 100) * 0.9) },
    clarity: { r: spatialRadius(6, box.h), a: r6((adj.clarity / 100) * 0.8) },
    sharpen: { r: spatialRadius(1, box.h), a: adj.sharpness > 0 ? r6((adj.sharpness / 100) * 1.5) : 0 },
    vignette: r6(adj.vignette / 100),
    grain: r6(Math.max(0, adj.grain) / 100),
  }
}

export const hasSpatial = (s: Spatial): boolean =>
  s.texture.a !== 0 || s.clarity.a !== 0 || s.sharpen.a !== 0 || s.vignette !== 0 || s.grain > 0

/** One mask per picture size and strength. */
export const vignetteKey = (box: { w: number; h: number }, v: number): string => `${box.w}x${box.h}@${v}`

/**
 * The vignette as a grey picture at the picture's size: the Photo Editor's factor `f = 1 − v·d²` (d from the centre,
 * over the half-diagonal). ffmpeg cannot multiply by more than 1, so a brightening vignette is stored as `255/f` and
 * divided by.
 */
export function vignetteMask(w: number, h: number, v: number): { mode: 'multiply' | 'divide'; data: Uint8Array } {
  const data = new Uint8Array(w * h)
  const cx = (w - 1) / 2, cy = (h - 1) / 2
  const maxD = Math.hypot(cx, cy) || 1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(x - cx, y - cy) / maxD
    const f = 1 - v * d * d
    data[y * w + x] = Math.max(0, Math.min(255, Math.round(v >= 0 ? 255 * f : 255 / f)))
  }
  return { mode: v >= 0 ? 'multiply' : 'divide', data }
}

/**
 * ffmpeg `noise=c0s=…` (luma, uniform, new each frame) giving the Photo Editor's grain spread: its noise is uniform in
 * ±24·g (std 13.86·g); ffmpeg's luma noise measured 0.329 RGB std per unit of strength.
 */
export const grainStrength = (grain: number): number => Math.round(((24 / Math.sqrt(3)) * grain) / 0.329)
