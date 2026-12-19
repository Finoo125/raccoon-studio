import type { TransitionKind } from '@/types/movie'

/**
 * The eight transitions exactly as ffmpeg's `vf_xfade.c` computes them, on RGB frames (0..1, unclamped). It is the
 * reference the preview's GLSL (`components/video-edit/engine/transitions.ts`) mirrors line for line, and what the
 * tests pin. Conventions copied from the source:
 * - `progress` runs from 1 (all A, the outgoing clip) to 0 (all B, the incoming clip);
 * - `mix(a, b, m) = a·m + b·(1 − m)`;
 * - ffmpeg mixes YUV planes. Mixing commutes with the YUV→RGB map, so RGB works, with one catch: its black is Y=0 and
 *   its white Y=255, beyond video black (16) and white (235). In RGB that is −16/219 and 239/219 before clipping.
 */

export interface Frame { width: number; height: number; data: Float32Array }

export const XFADE_BLACK = -16 / 219
export const XFADE_WHITE = 239 / 219

const mix = (a: number, b: number, m: number) => a * m + b * (1 - m)
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0))
  return t * t * (3 - 2 * t)
}

export function xfadeFrame(kind: TransitionKind, a: Frame, b: Frame, progress: number): Frame {
  const { width: w, height: h } = a
  const out: Frame = { width: w, height: h, data: new Float32Array(w * h * 3) }
  const A = a.data, B = b.data, O = out.data
  const px = (x: number, y: number) => (y * w + x) * 3
  const each = (fn: (x: number, y: number, o: number) => void) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) fn(x, y, px(x, y))
  }

  switch (kind) {
    case 'fade':
      each((_x, _y, o) => { for (let c = 0; c < 3; c++) O[o + c] = mix(A[o + c], B[o + c], progress) })
      break
    case 'fadeblack':
    case 'fadewhite': {
      const bg = kind === 'fadeblack' ? XFADE_BLACK : XFADE_WHITE
      const phase = 0.2
      const m0 = smoothstep(1 - phase, 1, progress)
      const m1 = smoothstep(phase, 1, progress)
      each((_x, _y, o) => { for (let c = 0; c < 3; c++) O[o + c] = mix(mix(A[o + c], bg, m0), mix(bg, B[o + c], m1), progress) })
      break
    }
    case 'wipeleft': {
      const z = Math.trunc(w * progress)
      each((x, _y, o) => { const src = x > z ? B : A; for (let c = 0; c < 3; c++) O[o + c] = src[o + c] })
      break
    }
    case 'slideleft': {
      const z = Math.trunc(-progress * w)
      each((x, y, o) => {
        const zx = z + x
        const zz = (zx % w) + w * (zx % w < 0 ? 1 : 0)
        const src = zx >= 0 && zx < w ? B : A
        const s = px(zz, y)
        for (let c = 0; c < 3; c++) O[o + c] = src[s + c]
      })
      break
    }
    case 'circleopen': {
      const hw = Math.trunc(w / 2), hh = Math.trunc(h / 2)
      const z = Math.hypot(hw, hh)
      const p = (progress - 0.5) * 3
      each((x, y, o) => {
        const m = smoothstep(0, 1, Math.hypot(x - hw, y - hh) / z + p)
        for (let c = 0; c < 3; c++) O[o + c] = mix(A[o + c], B[o + c], m)
      })
      break
    }
    case 'zoomin': {
      const zf = smoothstep(0.5, 1, progress)
      const m = smoothstep(0, 0.5, progress)
      each((x, y, o) => {
        const u = 0.5 + (x / w - 0.5) * zf
        const v = 0.5 + (y / h - 0.5) * zf
        const s = px(Math.ceil(u * (w - 1)), Math.ceil(v * (h - 1)))
        for (let c = 0; c < 3; c++) O[o + c] = mix(A[s + c], B[o + c], m)
      })
      break
    }
    case 'hblur': {
      const prog = progress <= 0.5 ? progress * 2 : (1 - progress) * 2
      const size = 1 + Math.trunc(Math.trunc(w / 2) * prog)
      for (let y = 0; y < h; y++) {
        for (let c = 0; c < 3; c++) {
          let s0 = 0, s1 = 0, cnt = size
          for (let x = 0; x < size; x++) { s0 += A[px(x, y) + c]; s1 += B[px(x, y) + c] }
          for (let x = 0; x < w; x++) {
            O[px(x, y) + c] = mix(s0 / cnt, s1 / cnt, progress)
            if (x + size < w) { s0 += A[px(x + size, y) + c] - A[px(x, y) + c]; s1 += B[px(x + size, y) + c] - B[px(x, y) + c] }
            else { s0 -= A[px(x, y) + c]; s1 -= B[px(x, y) + c]; cnt-- }
          }
        }
      }
      break
    }
  }
  return out
}
