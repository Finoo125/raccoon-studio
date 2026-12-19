import { describe, expect, test } from 'vitest'
import { ZERO_ADJUSTMENTS } from '@/lib/photo-edit/types'
import { applyPointGrade, cubeText } from './lut'
import {
  bakeTable, bakeTableYielding, defaultGrade, effectiveAdjustments, fromUserLook, gradeEditState, gradeTableKey, gradeTableSize, isNeutralGrade,
  lookPresetFrom,
} from './grade'

describe('saved looks (part 6)', () => {
  test('a look saved from Teal & Orange at 60 % bakes the same table as the grade it came from', () => {
    const g = {
      ...defaultGrade(),
      look: { id: 'teal-orange', intensity: 0.6 },
      adjustments: { ...defaultGrade().adjustments, contrast: 12, saturation: -8 },
    }
    const applied = fromUserLook(defaultGrade(), lookPresetFrom('Mine', g))
    expect(Array.from(bakeTable(applied, 9, null))).toEqual(Array.from(bakeTable(g, 9, null)))
  })

  test("a look saved in the Photo Editor keeps the clip's own built-in look, as the Photo Editor does", () => {
    const clip = { ...defaultGrade(), look: { id: 'sepia', intensity: 0.5 } }
    const fromPhotoEditor = { id: 'u1', name: 'Warm', custom: true, adjustments: { warmth: 20 } }
    expect(fromUserLook(clip, fromPhotoEditor).look).toEqual({ id: 'sepia', intensity: 0.5 })
  })
})

describe('clip grade', () => {
  test('the default grade is neutral; a look or one slider is not', () => {
    expect(isNeutralGrade(defaultGrade())).toBe(true)
    expect(isNeutralGrade(undefined)).toBe(true)
    expect(isNeutralGrade({ ...defaultGrade(), look: { id: 'noir', intensity: 1 } })).toBe(false)
    expect(isNeutralGrade({ ...defaultGrade(), adjustments: { ...ZERO_ADJUSTMENTS, vignette: 10 } })).toBe(false)
  })

  test('256³ only for the colour mixer; an imported LUT stays 33³ (worst pixel 3–7/255 there, 65³ no better)', () => {
    expect(gradeTableSize({ ...defaultGrade(), look: { id: 'teal-orange', intensity: 1 } })).toBe(33)
    const g = defaultGrade()
    g.hsl.green.lum = -40
    expect(gradeTableSize(g)).toBe(256)
    // Each 256³ table costs ffmpeg ~260 MB per clip; a LUT on every clip must not.
    expect(gradeTableSize({ ...defaultGrade(), lut: { file: 'a.cube', name: 'a', strength: 0.4 } })).toBe(33)
    expect(gradeTableSize({ ...g, lut: { file: 'a.cube', name: 'a', strength: 1 } })).toBe(256)
  })

  test('a bake in slices (yielding between them) gives the very same table', async () => {
    const g = { ...defaultGrade(), look: { id: 'teal-orange', intensity: 0.7 }, match: { gain: [1.1, 1, 0.9] as [number, number, number], offset: [3, 0, -2] as [number, number, number] } }
    g.hsl.blue.hue = -30
    g.curve.rgb = [{ x: 0, y: 0 }, { x: 100, y: 80 }, { x: 255, y: 255 }]
    expect(await bakeTableYielding(g, 33, null, 1000)).toEqual(bakeTable(g, 33, null))
  })

  test('the table key follows colour, not the spatial sliders', () => {
    const a = { ...defaultGrade(), look: { id: 'vivid', intensity: 0.7 } }
    expect(gradeTableKey(a)).toMatch(/^[0-9a-f]{16}$/)
    expect(gradeTableKey(a)).toBe(gradeTableKey(structuredClone(a)))
    expect(gradeTableKey({ ...a, adjustments: { ...a.adjustments, clarity: 40, vignette: 20, grain: 10 } })).toBe(gradeTableKey(a))
    expect(gradeTableKey({ ...a, adjustments: { ...a.adjustments, warmth: 5 } })).not.toBe(gradeTableKey(a))
  })

  test('a grade with only spatial sliders has no table key', () => {
    expect(gradeTableKey({ ...defaultGrade(), adjustments: { ...ZERO_ADJUSTMENTS, clarity: 30, grain: 5 } })).toBe('')
  })

  test('every table node is the Photo Editor grade of that colour', () => {
    const g = { ...defaultGrade(), look: { id: 'sunset', intensity: 0.8 } }
    const t = bakeTable(g, 33, null)
    for (const [r, gr, b] of [[0, 0, 0], [5, 17, 30], [32, 32, 32], [12, 0, 31]]) {
      const px = new Uint8ClampedArray([Math.round((r * 255) / 32), Math.round((gr * 255) / 32), Math.round((b * 255) / 32), 255])
      applyPointGrade({ data: px, width: 1, height: 1 }, gradeEditState(g))
      const i = (r + gr * 33 + b * 33 * 33) * 3
      expect([t[i], t[i + 1], t[i + 2]]).toEqual([px[0], px[1], px[2]])
    }
  })

  test('the colour match runs before the look', () => {
    const g = { ...defaultGrade(), look: { id: 'mono', intensity: 1 }, match: { gain: [2, 1, 1] as [number, number, number], offset: [0, 0, 0] as [number, number, number] } }
    const t = bakeTable(g, 33, null)
    const px = new Uint8ClampedArray([Math.round((8 * 255) / 32) * 2, 0, 0, 255])
    applyPointGrade({ data: px, width: 1, height: 1 }, gradeEditState({ ...g, match: undefined }))
    expect(t[8 * 3]).toBe(px[0])
  })

  test('cubeText writes the size and size³ lines, red fastest', () => {
    const text = cubeText(bakeTable(defaultGrade(), 2, null), 2)
    expect(text).toContain('LUT_3D_SIZE 2')
    const rows = text.trim().split('\n').slice(-8)
    expect(rows[0]).toBe('0.000000 0.000000 0.000000')
    expect(rows[1]).toBe('1.000000 0.000000 0.000000')
    expect(rows[7]).toBe('1.000000 1.000000 1.000000')
  })

  test('the look folds its clarity into the spatial sliders; dehaze is never used', () => {
    expect(effectiveAdjustments({ ...defaultGrade(), look: { id: 'dramatic', intensity: 0.5 } }).clarity).toBe(14)
    expect(gradeEditState({ ...defaultGrade(), adjustments: { ...ZERO_ADJUSTMENTS, dehaze: 50 } }).adjustments.dehaze).toBe(0)
  })
})
