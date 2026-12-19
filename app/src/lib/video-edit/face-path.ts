import type { FacePoint } from '@/types/movie'

/** A face's box in one frame, as fractions of the picture. */
export interface Box { x0: number; y0: number; x1: number; y1: number }

/** Smoothing of the face path: a Gaussian over 0.25 s (Results #6 judged the reframes with it). */
const SIGMA_SEC = 0.25
/** A path point every 4 frames (and the last): the export's crop expression stays short. */
const EVERY = 4

/** A part of the mask counts as the face from this share of its thickest part's thickness. */
const THICK = 0.65

/**
 * The face in each frame of a grey mask clip (white > 127), read as `frames` frames of w×h bytes; null where there is
 * none. SAM's "face" takes in the hair, so the box of the whole white area sat between a face and its ponytail and the
 * 9:16 crop cut the face (2.2 release test, B-40). The box is the mask's thick part only (a morphological opening):
 * every square inside the mask at least `THICK` as big as the biggest one. Against a face detector on that clip:
 * 0.024 of the width off instead of 0.061, and no frame with the face cut instead of 14.
 */
export function boxesFromGray(gray: Uint8Array, w: number, h: number, frames: number): (Box | null)[] {
  const out: (Box | null)[] = []
  // Each white pixel's distance to the nearest black one or the picture's edge (chessboard), with a black border.
  const W = w + 2
  const d = new Uint16Array(W * (h + 2))
  for (let f = 0; f < frames; f++) {
    const base = f * w * h
    let most = 0
    for (let y = 1; y <= h; y++) {
      for (let x = 1; x <= w; x++) {
        const i = y * W + x
        d[i] = gray[base + (y - 1) * w + x - 1] <= 127 ? 0 : 1 + Math.min(d[i - 1], d[i - W - 1], d[i - W], d[i - W + 1])
      }
    }
    for (let y = h; y >= 1; y--) {
      for (let x = w; x >= 1; x--) {
        const i = y * W + x
        if (!d[i]) continue
        d[i] = Math.min(d[i], 1 + Math.min(d[i + 1], d[i + W - 1], d[i + W], d[i + W + 1]))
        if (d[i] > most) most = d[i]
      }
    }
    if (!most) { out.push(null); continue }
    const r = Math.ceil(THICK * most)
    let x0 = W, y0 = h + 2, x1 = 0, y1 = 0
    for (let y = 1; y <= h; y++) {
      for (let x = 1; x <= w; x++) {
        if (d[y * W + x] < r) continue
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
    // Back to the thick part's own edges, in pixels from 0.
    out.push({ x0: (x0 - r) / w, y0: (y0 - r) / h, x1: (x1 + r - 1) / w, y1: (y1 + r - 1) / h })
  }
  return out
}

/**
 * The face's centre through the clip (spec §4.6, Results #6): a frame without a face holds the last one seen (the
 * first ones the first seen), smoothed by a Gaussian over SIGMA_SEC, a point every EVERY frames and the last. Frame k
 * is media time k / fps. Empty when no frame has a face.
 */
export function facePath(boxes: (Box | null)[], fps: number): FacePoint[] {
  const first = boxes.find((b) => b)
  if (!first) return []
  let last = first
  const centres = boxes.map((b) => {
    if (b) last = b
    return { x: (last.x0 + last.x1) / 2, y: (last.y0 + last.y1) / 2 }
  })
  const sigma = SIGMA_SEC * fps
  const r = Math.ceil(3 * sigma)
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sigma) ** 2))
  const sum = kernel.reduce((a, b) => a + b, 0)
  const n = centres.length
  const at = (i: number) => {
    let x = 0, y = 0
    kernel.forEach((k, j) => {
      const c = centres[Math.min(n - 1, Math.max(0, i + j - r))]
      x += k * c.x
      y += k * c.y
    })
    return { atSec: i / fps, x: x / sum, y: y / sum }
  }
  const out: FacePoint[] = []
  for (let i = 0; i < n - 1; i += EVERY) out.push(at(i))
  out.push(at(n - 1))
  return out
}
