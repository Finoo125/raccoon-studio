import { describe, expect, test } from 'vitest'
import type { MovieAsset, MovieProject } from '@/types/movie'
import { ZERO_ADJUSTMENTS } from '@/lib/photo-edit/types'
import { defaultGrade } from './grade'
import { buildPlan } from './plan'
import { relayoutVideo } from './timeline'
import { grainStrength, spatialOf, spatialRadius, vignetteMask } from './spatial'

describe('texture, clarity, sharpening, vignette, grain', () => {
  test("clarity's radius 6 is 4 at 720 lines and 12 at 2160", () => {
    expect(spatialRadius(6, 720)).toBe(4)
    expect(spatialRadius(6, 2160)).toBe(12)
    expect(spatialRadius(2, 1080)).toBe(2)
  })

  test('a radius is never below 1', () => {
    expect(spatialRadius(1, 360)).toBe(1)
    expect(spatialRadius(2, 100)).toBe(1)
  })

  test('the sliders and the look become radii and amounts', () => {
    const g = { ...defaultGrade(), look: { id: 'dramatic', intensity: 0.5 }, adjustments: { ...ZERO_ADJUSTMENTS, texture: 40, sharpness: 60, vignette: -30, grain: 20 } }
    expect(spatialOf(g, { w: 1280, h: 720 })).toEqual({
      texture: { r: 1, a: 0.36 }, clarity: { r: 4, a: 0.112 }, sharpen: { r: 1, a: 0.9 }, vignette: -0.3, grain: 0.2,
    })
    expect(spatialOf({ ...g, adjustments: { ...g.adjustments, sharpness: -50 } }, { w: 1280, h: 720 }).sharpen.a).toBe(0)
  })

  test('the vignette mask is 255 in the centre and 255·(1−v) in the corners', () => {
    const m = vignetteMask(5, 3, 0.4)
    expect(m.mode).toBe('multiply')
    expect(m.data[1 * 5 + 2]).toBe(255)
    expect(m.data[0]).toBe(Math.round(255 * 0.6))
    expect(m.data[14]).toBe(Math.round(255 * 0.6))
  })

  test('a negative vignette divides: its corner is round(255/(1+|v|))', () => {
    const m = vignetteMask(5, 3, -0.3)
    expect(m.mode).toBe('divide')
    expect(m.data[0]).toBe(Math.round(255 / 1.3))
    expect(m.data[7]).toBe(255)
  })

  test('the grain strength matches the Photo Editor in spread (ffmpeg luma noise: 0.329 RGB std per unit, measured)', () => {
    expect(grainStrength(0)).toBe(0)
    expect(grainStrength(1)).toBe(42)
    expect(grainStrength(0.2)).toBe(8)
  })

  test('vignette mask is made at the picture box size', () => {
    const ltx: MovieAsset = { id: 'l', kind: 'video', source: 'gallery', path: '/k.mp4', filename: 'k.mp4', durationSec: 5, width: 832, height: 1216, hasAudio: false }
    const p: MovieProject = relayoutVideo({
      version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '', settings: { width: 1280, height: 720, fps: 24, shape: '16:9' }, assets: [ltx],
      tracks: [{ id: 'v', kind: 'video', clips: [{ id: 'c', assetId: 'l', startSec: 0, inSec: 0, outSec: 4, volume: 1, grade: { ...defaultGrade(), adjustments: { ...ZERO_ADJUSTMENTS, vignette: 30 } } }] }],
    })
    const g = buildPlan(p).video[0].grade!
    expect(g.box).toEqual({ w: 492, h: 720 })
    expect(g.vignette).toBe(0.3)
  })
})
