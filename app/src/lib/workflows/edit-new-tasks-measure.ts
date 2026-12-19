/**
 * Edit Video part 3's test round: the measures beyond part 2's (`edit-mark-live.ts`). SAM 3.1 finds things by name
 * on an output clip; the rest are pure arithmetic on grey masks, RGB buffers, sample series and ffmpeg output.
 */
import { execFileSync } from 'node:child_process'
import { SAM3_FILE } from './edit-select'
import type { Box } from '@/lib/generation/mask-area'
import type { ComfyUIPrompt } from '@/types/comfyui'

/** SAM 3.1 looking for `words` on every `every`-th frame of a clip, saved as one mask picture per frame. */
export function detectGraph(o: {
  clip: string; words: string; every: number; size: { w: number; h: number }; frames: number; prefix: string
}): ComfyUIPrompt {
  return {
    'd:load': {
      class_type: 'VHS_LoadVideo',
      inputs: {
        video: o.clip, force_rate: 24, custom_width: o.size.w, custom_height: o.size.h, frame_load_cap: o.frames,
        skip_first_frames: 0, select_every_nth: o.every,
      },
    },
    'd:ckpt': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: SAM3_FILE.name } },
    'd:text': { class_type: 'CLIPTextEncode', inputs: { text: o.words, clip: ['d:ckpt', 1] } },
    'd:det': {
      class_type: 'SAM3_Detect',
      inputs: { model: ['d:ckpt', 0], image: ['d:load', 0], conditioning: ['d:text', 0], threshold: 0.4, refine_iterations: 2, individual_masks: false },
    },
    'd:img': { class_type: 'MaskToImage', inputs: { mask: ['d:det', 0] } },
    'd:save': { class_type: 'SaveImage', inputs: { images: ['d:img', 0], filename_prefix: o.prefix } },
  } as ComfyUIPrompt
}

/** Share of the mark's pixels (> 127) the mask also covers; 0 for an empty mark. */
export function shareInside(mask: Uint8Array, mark: Uint8Array): number {
  let n = 0, hit = 0
  for (let i = 0; i < mark.length; i++) {
    if (mark[i] <= 127) continue
    n++
    if (mask[i] > 127) hit++
  }
  return n ? hit / n : 0
}

export function boxOf(grey: Uint8Array, w: number, h: number): Box | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (grey[y * w + x] <= 127) continue
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

export function iou(a: Box | null, b: Box | null): number {
  if (!a || !b) return 0
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  const inter = Math.max(0, w) * Math.max(0, h)
  return inter / (a.w * a.h + b.w * b.h - inter)
}

/** Pearson correlation over the shorter series; 0 when either is constant. */
export function pearson(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length)
  if (n < 2) return 0
  let ma = 0, mb = 0
  for (let i = 0; i < n; i++) { ma += a[i] / n; mb += b[i] / n }
  let sab = 0, saa = 0, sbb = 0
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma, db = b[i] - mb
    sab += da * db; saa += da * da; sbb += db * db
  }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0
}

export function meanRgbInside(px: Buffer, mask: Uint8Array): [number, number, number] | null {
  const s = [0, 0, 0]
  let n = 0
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] <= 127) continue
    s[0] += px[3 * i]; s[1] += px[3 * i + 1]; s[2] += px[3 * i + 2]
    n++
  }
  return n ? [s[0] / n, s[1] / n, s[2] / n] : null
}

export const rgbDistance = (a: [number, number, number], b: [number, number, number]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** sRGB (0–255) → CIE Lab (D65), the same formulas as app/live/edit-new-tasks-colormatch.py. */
export function labOf(rgb: [number, number, number]): [number, number, number] {
  const [r, g, b] = rgb.map((v) => { const c = v / 255; return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92 })
  const xyz = [(0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089]
  const [fx, fy, fz] = xyz.map((t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116))
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

/** Distance of two colours in hue and saturation only (Lab a*b*): a region in shade does not count as changed. */
export const abDistance = (a: [number, number, number], b: [number, number, number]): number => {
  const [, a1, b1] = labOf(a), [, a2, b2] = labOf(b)
  return Math.hypot(a1 - a2, b1 - b2)
}

const samples = (file: string): number[] => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { maxBuffer: 1 << 28 })
  return Array.from({ length: raw.length >> 1 }, (_, i) => raw.readInt16LE(2 * i))
}

/** Correlation of two files' soundtracks, mono at 16 kHz. */
export const audioCorrelation = (a: string, b: string): number => pearson(samples(a), samples(b))

const frameHashes = (file: string): string[] =>
  execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v', '-f', 'framemd5', '-'], { maxBuffer: 1 << 26 }).toString()
    .split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop()!.trim())

/** The two files decode to the same frames, bit for bit. */
export function framesIdentical(a: string, b: string): boolean {
  const ha = frameHashes(a), hb = frameHashes(b)
  return ha.length === hb.length && ha.every((h, i) => h === hb[i])
}
