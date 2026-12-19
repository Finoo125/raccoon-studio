import { applyAdjustments } from '@/lib/photo-edit/adjustments'
import { applyColorGrade } from '@/lib/photo-edit/color-grade'
import { applyColorWheels } from '@/lib/photo-edit/color-wheels'
import { isIdentityCurve, toneLuts } from '@/lib/photo-edit/curve'
import { PRESETS, applyPreset } from '@/lib/photo-edit/presets'
import type { EditState, ImageLike } from '@/lib/photo-edit/types'

/**
 * A clip's grade as one 3D LUT (`.cube`), sampled from the Photo Editor's own per-pixel code, so the browser preview
 * (a WebGL 3D texture) and the ffmpeg export (`lut3d`) read the same numbers instead of each translating sliders.
 *
 * Only point operations go in: everything that looks at neighbouring pixels or at the pixel's position stays a filter
 * of its own (presence, sharpening, vignette, grain), as in the pro tools' LUT exports (spec §4.1).
 */

/**
 * Grid size for parity with the Photo Editor (measured in lut.live.test.ts, spec Results #1): every preset, curve, wheel
 * and slider grade reaches 50–52 dB at 33³. The colour mixer needs a finer table (44 dB at 33³); part 2 measures the
 * Hald 256³ fallback and picks a size per grade.
 */
export const cubeSizeForParity = 33

const SPATIAL_OFF = { texture: 0, clarity: 0, dehaze: 0, sharpness: 0, vignette: 0, grain: 0 }

/** The Photo Editor's point operations, in its order, on any image: what the LUT stands for. */
export function applyPointGrade(img: ImageLike, state: EditState): void {
  const preset = PRESETS.find((p) => p.id === state.filter.id) ?? PRESETS[0]
  const adj = { ...applyPreset(state.adjustments, preset, state.filter.intensity), ...SPATIAL_OFF }
  applyAdjustments(img, adj, isIdentityCurve(state.curve) ? null : toneLuts(state.curve), state.hsl)
  if (preset.grade) applyColorGrade(img, preset.grade, state.filter.intensity)
  applyColorWheels(img, state.wheels)
}

/** Every colour of a size³ grid as RGBA pixels, red fastest, then green, then blue (`.cube` and Hald order). */
export function identityTable(size: number): Uint8ClampedArray {
  const n = size ** 3
  const data = new Uint8ClampedArray(n * 4)
  const step = 255 / (size - 1)
  for (let i = 0; i < n; i++) {
    data[i * 4] = Math.round((i % size) * step)
    data[i * 4 + 1] = Math.round((Math.floor(i / size) % size) * step)
    data[i * 4 + 2] = Math.round(Math.floor(i / (size * size)) * step)
    data[i * 4 + 3] = 255
  }
  return data
}

/** RGBA pixels → packed RGB bytes. */
export function rgbOf(rgba: Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array((rgba.length / 4) * 3)
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) { out[j] = rgba[i]; out[j + 1] = rgba[i + 1]; out[j + 2] = rgba[i + 2] }
  return out
}

/** A baked table (RGB bytes, grid order) as `.cube` text. */
export function cubeText(table: Uint8Array, size: number): string {
  const lines = ['TITLE "Raccoon Studio grade"', `LUT_3D_SIZE ${size}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1']
  for (let i = 0; i < table.length; i += 3) {
    lines.push(`${(table[i] / 255).toFixed(6)} ${(table[i + 1] / 255).toFixed(6)} ${(table[i + 2] / 255).toFixed(6)}`)
  }
  return lines.join('\n') + '\n'
}

export function bakeCube(state: EditState, size: number): string {
  const data = identityTable(size)
  applyPointGrade({ data, width: size ** 3, height: 1 }, state)
  return cubeText(rgbOf(data), size)
}
