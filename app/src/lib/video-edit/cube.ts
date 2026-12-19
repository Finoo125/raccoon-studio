/**
 * Imported `.cube` LUTs (spec §4.1): parsed here and baked into the clip's own colour table, so neither renderer ever
 * reads a user's file directly. Read the way the format is written in the wild: comments, blank lines, CRLF, a TITLE,
 * DOMAIN_MIN/MAX or LUT_3D_INPUT_RANGE; red changes fastest. A 1D table (Resolve's shaper, before a 3D table, or alone)
 * is applied per channel first.
 */

export interface CubeLut {
  size: number
  /** RGB, 0..1, red fastest, then green, then blue. */
  data: Float32Array
  min: [number, number, number]
  max: [number, number, number]
  /** A 1D table per channel applied before the 3D one: `size` RGB rows over `min..max`. */
  shaper?: { size: number; data: Float32Array; min: number; max: number }
}

const MAX_SIZE = 256

export function parseCube(text: string): CubeLut {
  let size = 0
  let size1d = 0
  let range1d: [number, number] = [0, 1]
  let min: [number, number, number] = [0, 0, 0]
  let max: [number, number, number] = [1, 1, 1]
  const values: number[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const [word, ...rest] = line.split(/\s+/)
    if (word === 'LUT_1D_SIZE') { size1d = Number(rest[0]); continue }
    if (word === 'LUT_1D_INPUT_RANGE') { range1d = [Number(rest[0]), Number(rest[1])]; continue }
    if (word === 'LUT_3D_SIZE') { size = Number(rest[0]); continue }
    if (word === 'LUT_3D_INPUT_RANGE') { min = [Number(rest[0]), Number(rest[0]), Number(rest[0])]; max = [Number(rest[1]), Number(rest[1]), Number(rest[1])]; continue }
    if (word === 'DOMAIN_MIN') { min = rest.slice(0, 3).map(Number) as [number, number, number]; continue }
    if (word === 'DOMAIN_MAX') { max = rest.slice(0, 3).map(Number) as [number, number, number]; continue }
    if (/^[A-Z_]+$/.test(word)) continue // TITLE and other keywords
    const nums = [word, ...rest].slice(0, 3).map(Number)
    if (nums.length === 3 && nums.every(Number.isFinite)) values.push(...nums)
  }
  let shaper: CubeLut['shaper']
  if (size1d) {
    if (!Number.isInteger(size1d) || size1d < 2 || size1d > 65536) throw new Error('This is not a .cube LUT')
    if (!(range1d[1] > range1d[0])) throw new Error('This .cube LUT has an empty domain')
    // The 1D rows come first (Resolve writes the shaper before the 3D table).
    shaper = { size: size1d, data: Float32Array.from(values.splice(0, size1d * 3)), min: range1d[0], max: range1d[1] }
    if (shaper.data.length < size1d * 3) throw new Error('This .cube file is cut short')
    if (!size) return { size: 2, data: Float32Array.from(IDENTITY_2), min: [0, 0, 0], max: [1, 1, 1], shaper }
  }
  if (!Number.isInteger(size) || size < 2 || size > MAX_SIZE) throw new Error('This is not a .cube LUT')
  if (values.length < size ** 3 * 3) throw new Error('This .cube file is cut short')
  if (min.some((v, i) => !(max[i] > v))) throw new Error('This .cube LUT has an empty domain')
  return { size, data: Float32Array.from(values.slice(0, size ** 3 * 3)), min, max, ...(shaper ? { shaper } : {}) }
}

/** The 2³ identity, red fastest: a 1D-only file's 3D half. */
const IDENTITY_2 = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1]

/** A shaper's value for channel `c` at `v` (0..1 units in, the 3D table's input units out), linear like Resolve's. */
function shape(s: NonNullable<CubeLut['shaper']>, c: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - s.min) / (s.max - s.min))) * (s.size - 1)
  const i = Math.min(s.size - 2, Math.floor(t))
  const f = t - i
  return s.data[i * 3 + c] * (1 - f) + s.data[(i + 1) * 3 + c] * f
}

/** The LUT's colour for an RGB colour (0..255 in and out), trilinear like ffmpeg's `lut3d`. */
export function sampleCube(lut: CubeLut, r: number, g: number, b: number): [number, number, number] {
  const n = lut.size
  const pos = [r, g, b].map((v, i) => {
    const u = lut.shaper ? shape(lut.shaper, i, v / 255) : v / 255
    const t = Math.min(1, Math.max(0, (u - lut.min[i]) / (lut.max[i] - lut.min[i])))
    return t * (n - 1)
  })
  const i0 = pos.map((p) => Math.min(n - 2, Math.floor(p)))
  const f = pos.map((p, i) => p - i0[i])
  const at = (x: number, y: number, z: number, c: number) => lut.data[((z * n + y) * n + x) * 3 + c]
  const out: [number, number, number] = [0, 0, 0]
  for (let c = 0; c < 3; c++) {
    const [x, y, z] = i0
    const [fx, fy, fz] = f
    const c00 = at(x, y, z, c) * (1 - fx) + at(x + 1, y, z, c) * fx
    const c10 = at(x, y + 1, z, c) * (1 - fx) + at(x + 1, y + 1, z, c) * fx
    const c01 = at(x, y, z + 1, c) * (1 - fx) + at(x + 1, y, z + 1, c) * fx
    const c11 = at(x, y + 1, z + 1, c) * (1 - fx) + at(x + 1, y + 1, z + 1, c) * fx
    out[c] = Math.min(255, Math.max(0, ((c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz) * 255))
  }
  return out
}
