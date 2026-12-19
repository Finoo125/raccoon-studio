import type { FacePoint, MovieClip } from '@/types/movie'

/** A face's box in one frame, as fractions of the picture. */
export interface Box { x0: number; y0: number; x1: number; y1: number }

/** Smoothing of the face path: a Gaussian over 0.25 s (Results #6 judged the reframes with it). */
const SIGMA_SEC = 0.25
/** A path point every 4 frames (and the last), and about 6 a second where fewer frames were read (`faceRate`). */
const everyAt = (fps: number) => Math.max(1, Math.min(4, Math.round(fps / 6)))

/** A file up to this long is looked through whole, so trimming it never needs a new path. */
const WHOLE_SEC = 30
/** Of a longer one, the part in the film and this much around it: a small trim outward needs no new path either. */
const AROUND_SEC = 5

/** The part of a file a face is looked for in (B-55): the whole of a short one, else the clip's trim and a little around it. */
export function facePart(fileSec: number, fromSec: unknown, toSec: unknown): { fromSec: number; toSec: number } {
  const ok = typeof fromSec === 'number' && typeof toSec === 'number' && fromSec >= 0 && toSec > fromSec
  if (!ok || fileSec <= WHOLE_SEC) return { fromSec: 0, toSec: fileSec }
  return { fromSec: Math.max(0, fromSec - AROUND_SEC), toSec: Math.min(fileSec, toSec + AROUND_SEC) }
}

/**
 * Frames a second SAM reads of a part: all of them up to a minute (1,440 frames, about a minute of work), then fewer,
 * never under 6, so ten minutes are one job of ~2.5 minutes instead of 10 and ComfyUI's other jobs get their turn.
 */
export const faceRate = (sec: number, fps: number): number => Math.min(fps, Math.max(6, Math.round((1440 / sec) * 100) / 100))

/** Does this clip show a part of its (long) file that its face path does not reach? */
export function faceUncovered(c: MovieClip, fileSec: number): boolean {
  const path = c.frame?.mode === 'fill' ? c.frame.followFace?.path : undefined
  return fileSec > WHOLE_SEC && !!path?.length && (c.inSec < path[0].atSec - 1 || c.outSec > path[path.length - 1].atSec + 1)
}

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
  const seen = new Uint8Array(d.length)
  let last: { x: number; y: number } | null = null
  for (let f = 0; f < frames; f++) {
    const base = f * w * h
    for (let y = 1; y <= h; y++) {
      for (let x = 1; x <= w; x++) {
        const i = y * W + x
        d[i] = gray[base + (y - 1) * w + x - 1] <= 127 ? 0 : 1 + Math.min(d[i - 1], d[i - W - 1], d[i - W], d[i - W + 1])
      }
    }
    for (let y = h; y >= 1; y--) {
      for (let x = w; x >= 1; x--) {
        const i = y * W + x
        if (d[i]) d[i] = Math.min(d[i], 1 + Math.min(d[i + 1], d[i + W - 1], d[i + W], d[i + W + 1]))
      }
    }
    // Two people's faces are two white areas: one box around both sat on the empty middle (B-37). One area is followed.
    seen.fill(0)
    const areas: { most: number; px: number[] }[] = []
    for (let i = W; i < W * (h + 1); i++) {
      if (!d[i] || seen[i]) continue
      seen[i] = 1
      const px = [i]
      let most = 0
      for (let k = 0; k < px.length; k++) {
        const p = px[k]
        if (d[p] > most) most = d[p]
        for (const q of [p - W - 1, p - W, p - W + 1, p - 1, p + 1, p + W - 1, p + W, p + W + 1]) {
          if (d[q] && !seen[q]) { seen[q] = 1; px.push(q) }
        }
      }
      areas.push({ most, px })
    }
    if (!areas.length) { out.push(null); continue }
    // The face followed so far while it is at least half as thick as the biggest one; else the biggest.
    const biggest = areas.reduce((a, b) => (b.most > a.most ? b : a))
    const boxes: Box[] = areas.filter((a) => a === biggest || (last && a.most >= biggest.most / 2))
      .map((a) => thickBox(a.px, a.most, d, W))
    const far = (b: Box): number => (last ? Math.hypot((b.x0 + b.x1) / 2 - last.x, (b.y0 + b.y1) / 2 - last.y) : 0)
    const box: Box = last ? boxes.reduce((a, b) => (far(b) < far(a) ? b : a)) : boxes[0]
    last = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }
    out.push({ x0: box.x0 / w, y0: box.y0 / h, x1: box.x1 / w, y1: box.y1 / h })
  }
  return out
}

/** The box, in pixels, of a white area's thick part (`THICK`). */
function thickBox(px: number[], most: number, d: Uint16Array, W: number): Box {
  const r = Math.ceil(THICK * most)
  let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0
  for (const p of px) {
    if (d[p] < r) continue
    const x = p % W, y = Math.floor(p / W)
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  // Back to the thick part's own edges, in pixels from 0.
  return { x0: x0 - r, y0: y0 - r, x1: x1 + r - 1, y1: y1 + r - 1 }
}

/**
 * The face's centre through the clip (spec §4.6, Results #6): a frame without a face holds the last one seen (the
 * first ones the first seen), smoothed by a Gaussian over SIGMA_SEC, a point every few frames (`everyAt`) and the last. Frame k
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
  for (let i = 0; i < n - 1; i += everyAt(fps)) out.push(at(i))
  out.push(at(n - 1))
  return out
}
