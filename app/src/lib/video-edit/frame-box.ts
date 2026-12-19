import { gainAt } from './sound'

/**
 * Where a clip's picture lands in the output frame, with ffmpeg's own rounding, so the preview places it on the same
 * pixels as the export's `scale=…:force_original_aspect_ratio=…` + `pad` (fit) or `crop` (fill):
 * - sizes are `av_rescale` (round half away from zero); fit floors them to even (`force_divisible_by=2`);
 * - pad and crop offsets are `(a-b)/2` rounded half to even (C `lrint`; measured: a 575.5 crop lands on 576), then
 *   rounded down to even (4:2:0 chroma alignment).
 * `ox`/`oy` are negative when the picture is cropped.
 */
export interface FrameBox { dw: number; dh: number; ox: number; oy: number }

const rescale = (a: number, b: number, c: number) => Math.round((a * b) / c)
const evenDown = (n: number) => n & ~1
/** C `lrint` in the default rounding mode: halves go to the even neighbour. */
const lrint = (x: number) => {
  const f = Math.floor(x)
  const d = x - f
  return d > 0.5 || (d === 0.5 && f % 2 !== 0) ? f + 1 : f
}

export function frameBox(mode: 'fit' | 'fill', sw: number, sh: number, W: number, H: number): FrameBox {
  const tmpW = rescale(H, sw, sh)
  const tmpH = rescale(W, sh, sw)
  if (mode === 'fit') {
    const dw = evenDown(Math.min(tmpW, W))
    const dh = evenDown(Math.min(tmpH, H))
    return { dw, dh, ox: evenDown(lrint((W - dw) / 2)), oy: evenDown(lrint((H - dh) / 2)) }
  }
  const dw = Math.max(tmpW, W)
  const dh = Math.max(tmpH, H)
  return { dw, dh, ox: -evenDown(lrint((dw - W) / 2)) || 0, oy: -evenDown(lrint((dh - H) / 2)) || 0 }
}

/**
 * A followed fill's offset at clip frame `n` (spec §4.5), in scaled pixels along its free axis (`dw` the scaled picture,
 * `W` the frame, on that axis): the line's value, clamped inside the picture, truncated and made even, as ffmpeg's
 * `crop` does with an expression (`av_clip`, an int, then chroma alignment).
 */
export function followOffset(follow: { line: { t: number; gain: number }[] }, n: number, dw: number, W: number): number {
  const v = gainAt(follow.line, 0, n)
  return evenDown(Math.floor(Math.min(Math.max(v, 0), dw - W)))
}

/** The largest window of the frame's shape centred in a picture (Crop by hand's start), as fractions of the picture. */
export function centredCrop(sw: number, sh: number, W: number, H: number): { x: number; y: number; w: number; h: number } {
  const k = (sw / sh) / (W / H)
  return k > 1 ? { x: (1 - 1 / k) / 2, y: 0, w: 1 / k, h: 1 } : { x: 0, y: (1 - k) / 2, w: 1, h: k }
}
