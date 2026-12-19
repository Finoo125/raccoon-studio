import type { ClipGrade } from '@/types/movie'
import { isIdentityMixer } from '@/lib/photo-edit/adjustments'
import { isNeutralWheels } from '@/lib/photo-edit/color-wheels'
import { isIdentityCurve } from '@/lib/photo-edit/curve'
import { PRESETS, applyPreset } from '@/lib/photo-edit/presets'
import {
  HUE_BANDS, ZERO_ADJUSTMENTS, defaultColorWheels, defaultEditState, defaultHslMixer, defaultToneCurve,
  type Adjustments, type EditState, type Preset,
} from '@/lib/photo-edit/types'
import { applyPointGrade, identityTable, rgbOf } from './lut'
import { sampleCube, type CubeLut } from './cube'
import { presetFromState, stateFromPreset } from '@/lib/photo-edit/user-presets'

/**
 * A clip's grade (spec §4.1, part 2 plan Task 2). Its point operations become one colour table, sampled from the Photo
 * Editor's own code; the size follows the measurement (Results #8): 33³ normally, the exact 256³ once the colour mixer
 * or an imported LUT is in it (the mixer's hue bands flip near grey, which no coarser grid can follow).
 */

/** The sliders that are point operations (they go in the table); the rest run as filters of their own. */
const POINT_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'warmth', 'tint', 'vibrance', 'saturation'] as const
const SPATIAL_KEYS = ['texture', 'clarity', 'sharpness', 'vignette', 'grain'] as const

export function defaultGrade(): ClipGrade {
  return {
    look: { id: 'original', intensity: 1 },
    adjustments: { ...ZERO_ADJUSTMENTS },
    curve: defaultToneCurve(),
    hsl: defaultHslMixer(),
    wheels: defaultColorWheels(),
  }
}

const lookOf = (g: ClipGrade) => PRESETS.find((p) => p.id === g.look.id) ?? PRESETS[0]
const neutralLook = (g: ClipGrade) => lookOf(g).id === 'original' || g.look.intensity <= 0

/** The sliders with the look folded in, as the Photo Editor applies them (dehaze is never used). */
export function effectiveAdjustments(g: ClipGrade): Adjustments {
  return { ...applyPreset(g.adjustments, lookOf(g), g.look.intensity), dehaze: 0 }
}

/** True when the grade changes no colour (texture, clarity and the other filters aside). */
function colourNeutral(g: ClipGrade): boolean {
  return neutralLook(g) && POINT_KEYS.every((k) => g.adjustments[k] === 0) && isIdentityCurve(g.curve)
    && isIdentityMixer(g.hsl) && isNeutralWheels(g.wheels) && !g.lut && !g.match
}

export function isNeutralGrade(g?: ClipGrade): boolean {
  if (!g) return true
  const adj = effectiveAdjustments(g)
  return colourNeutral(g) && SPATIAL_KEYS.every((k) => adj[k] === 0)
}

/** `from`'s grade for a clip whose grade is `to`: the clip keeps its own colour match, which is fitted to it alone. */
export function gradeKeepingMatch(from: ClipGrade, to: ClipGrade): ClipGrade {
  const { match: _m, ...rest } = structuredClone(from) // eslint-disable-line @typescript-eslint/no-unused-vars
  return to.match ? { ...rest, match: to.match } : rest
}

/** Anything Simple cannot set (sliders, curve, wheels, mixer, LUT): the grade with its look and match taken away. */
export function gradeBeyondLook(g?: ClipGrade): boolean {
  return !!g && !isNeutralGrade({ ...g, look: defaultGrade().look, match: undefined })
}

export function gradeTableSize(g: ClipGrade): 33 | 256 {
  // Only the mixer needs 256³ (its hue bands flip on near-grey pixels); an imported LUT measured 3–7/255 at 33³.
  return isIdentityMixer(g.hsl) ? 33 : 256
}

/** FNV-1a over two 32-bit lanes: a short stable name for a table. */
export function hash(text: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193 ^ 0x5bd1e995
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 13)
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}

/**
 * Same key, same table: everything that changes colour, in a fixed order (two equal grades written with their keys in
 * another order get the same key). '' when the grade changes no colour, so neither renderer runs a table.
 */
export function gradeTableKey(g: ClipGrade): string {
  if (colourNeutral(g)) return ''
  const pts = (ps: { x: number; y: number }[]) => ps.map((p) => [p.x, p.y])
  const w = (s: { hue: number; sat: number; lum: number }) => [s.hue, s.sat, s.lum]
  return hash(JSON.stringify([
    neutralLook(g) ? null : [g.look.id, g.look.intensity],
    POINT_KEYS.map((k) => g.adjustments[k]),
    [pts(g.curve.rgb), pts(g.curve.r), pts(g.curve.g), pts(g.curve.b)],
    HUE_BANDS.map((b) => w(g.hsl[b])),
    [w(g.wheels.shadows), w(g.wheels.midtones), w(g.wheels.highlights), g.wheels.blending, g.wheels.balance],
    g.lut ? [g.lut.file, g.lut.strength] : null,
    g.match ? [g.match.gain, g.match.offset] : null,
  ]))
}

/**
 * Save as look: the grade's sliders, curve, mixer and wheels, and its built-in look (a look's split toning is no
 * slider, so it is kept by name; dropping it changed the colours).
 */
export function lookPresetFrom(name: string, g: ClipGrade): Preset {
  return { ...presetFromState(name, gradeEditState(g)), look: { ...g.look } }
}

/**
 * A saved look sets the sliders, curve, mixer and wheels. Its built-in look comes with it when it was saved here; a
 * look saved in the Photo Editor has none, and the clip keeps its own (as the Photo Editor does).
 */
export function fromUserLook(g: ClipGrade, preset: Preset): ClipGrade {
  const s = stateFromPreset(preset)
  return { ...g, ...s, adjustments: { ...s.adjustments, dehaze: 0 }, look: preset.look ? { ...preset.look } : g.look }
}

/** The grade as the Photo Editor's edit state (what `applyPointGrade` reads). */
export function gradeEditState(g: ClipGrade): EditState {
  return {
    ...defaultEditState(),
    adjustments: { ...g.adjustments, dehaze: 0 },
    curve: g.curve,
    hsl: g.hsl,
    wheels: g.wheels,
    filter: g.look,
  }
}

/**
 * The grade's table: every colour of a size³ grid through the colour match, then the Photo Editor's point operations
 * (vignette and the other filters off), then the imported LUT mixed in by its strength. RGB bytes, red fastest, then
 * green, then blue. `lut` is the parsed file of `g.lut` (null when the grade has none).
 */
export function bakeTable(g: ClipGrade, size: number, lut: CubeLut | null): Uint8Array {
  const data = identityTable(size)
  gradePixels(data, g, lut)
  return rgbOf(data)
}

/**
 * `bakeTable` in slices of `slice` colours, yielding between them: the server's 256³ bake takes ~3 s, which would
 * otherwise hold every other request for that long. Same table.
 */
export async function bakeTableYielding(g: ClipGrade, size: number, lut: CubeLut | null, slice = 65536): Promise<Uint8Array> {
  const data = identityTable(size)
  const yieldNow = () => new Promise<void>((r) => (typeof setImmediate === 'function' ? setImmediate(r) : setTimeout(r, 0)))
  for (let i = 0; i < data.length; i += slice * 4) {
    gradePixels(data.subarray(i, i + slice * 4), g, lut)
    await yieldNow()
  }
  return rgbOf(data)
}

let fingerprint: string | null = null
/**
 * A short name for what the bake code does today: a probe grade touching every operation (look, sliders, curve, mixer,
 * wheels, match), baked at 5³ and hashed. Cached tables live under it, so an update that changes the Photo Editor's
 * colour code never reuses tables the old code made.
 */
export function bakeFingerprint(): string {
  if (fingerprint) return fingerprint
  const g = defaultGrade()
  g.look = { id: 'teal-orange', intensity: 0.6 }
  g.adjustments = { ...g.adjustments, contrast: 20, warmth: 15, tint: -5, vibrance: 10, saturation: 5, highlights: -10, shadows: 10, whites: 5, blacks: -5 }
  g.curve.rgb = [{ x: 0, y: 0 }, { x: 96, y: 80 }, { x: 255, y: 255 }]
  g.hsl.blue.hue = -20
  g.hsl.orange.sat = 15
  g.wheels.shadows = { hue: 200, sat: 20, lum: 0 }
  g.match = { gain: [1.05, 1, 0.95], offset: [2, 0, -2] }
  fingerprint = hash(Array.from(bakeTable(g, 5, null)).join(','))
  return fingerprint
}

/** The grade on RGBA pixels, in place: what `bakeTable` does to each grid colour (and the measurements' truth). */
export function gradePixels(data: Uint8ClampedArray, g: ClipGrade, lut: CubeLut | null): void {
  if (g.match) {
    const { gain, offset } = g.match
    for (let i = 0; i < data.length; i += 4) {
      data[i] = gain[0] * data[i] + offset[0]
      data[i + 1] = gain[1] * data[i + 1] + offset[1]
      data[i + 2] = gain[2] * data[i + 2] + offset[2]
    }
  }
  applyPointGrade({ data, width: data.length / 4, height: 1 }, gradeEditState(g))
  if (g.lut && lut && g.lut.strength > 0) {
    const k = Math.min(1, g.lut.strength)
    for (let i = 0; i < data.length; i += 4) {
      const c = sampleCube(lut, data[i], data[i + 1], data[i + 2])
      data[i] = data[i] + (c[0] - data[i]) * k
      data[i + 1] = data[i + 1] + (c[1] - data[i + 1]) * k
      data[i + 2] = data[i + 2] + (c[2] - data[i + 2]) * k
    }
  }
}
