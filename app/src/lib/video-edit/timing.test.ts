import { describe, expect, test } from 'vitest'
import type { ClipSpeed, Freeze, MovieClip } from '@/types/movie'
import { CURVE_PRESETS, clipSegments, isRetimed, mediaToOutput, outputToMedia, playbackToMedia, rateAt, retimedLength, splitSpeed } from './timing'

const FPS = 24
const clip = (inSec: number, outSec: number, speed?: ClipSpeed, freezes?: Freeze[]): MovieClip => ({
  id: 'c', assetId: 'a', startSec: 0, inSec, outSec, volume: 1, ...(speed ? { speed } : {}), ...(freezes ? { freezes } : {}),
})
const total = (c: MovieClip) => clipSegments(c, FPS).reduce((n, s) => n + s.frames, 0)
const hero = (): ClipSpeed => ({ rate: 1, curve: { preset: 'hero', points: CURVE_PRESETS.hero } })

describe('timing', () => {
  test('a clip that is not retimed is one segment at 1×', () => {
    const c = clip(1, 7)
    expect(isRetimed(c)).toBe(false)
    expect(clipSegments(c, FPS)).toEqual([{ startFrame: 0, frames: 144, u0: 0, rate: 1 }])
  })

  test('a clip at 2× is half as long', () => {
    const c = clip(0, 6, { rate: 2 })
    expect(total(c)).toBe(72)
    expect(retimedLength(c)).toBe(3)
  })

  test('0.5× is twice as long', () => {
    expect(total(clip(0, 6, { rate: 0.5 }))).toBe(288)
  })

  test('a freeze adds its length and holds one position', () => {
    expect(clipSegments(clip(0, 6, undefined, [{ atSec: 2, durationSec: 2 }]), FPS)).toEqual([
      { startFrame: 0, frames: 48, u0: 0, rate: 1 },
      { startFrame: 48, frames: 48, u0: 2, rate: 0 },
      { startFrame: 96, frames: 96, u0: 2, rate: 1 },
    ])
  })

  test('segment frames add up to the rounded length', () => {
    const c = clip(0, 5.2, hero())
    const segs = clipSegments(c, FPS)
    expect(total(c)).toBe(Math.round(retimedLength(c) * FPS))
    for (const s of segs) expect(s.frames).toBeLessThanOrEqual(7)
    segs.forEach((s, i) => { if (i > 0) expect(s.startFrame).toBe(segs[i - 1].startFrame + segs[i - 1].frames) })
  })

  test('a curve never shows media out of order', () => {
    const segs = clipSegments(clip(0, 5.2, hero()), FPS)
    for (let i = 1; i < segs.length; i++) expect(segs[i].u0).toBeGreaterThan(segs[i - 1].u0)
    const last = segs[segs.length - 1]
    expect(last.u0 + (last.frames / FPS) * last.rate).toBeCloseTo(5.2, 6)
  })

  test('reverse maps playback 0 to the trim end', () => {
    const c = clip(1, 5, { rate: 1, reverse: true })
    expect(isRetimed(c)).toBe(true)
    expect(playbackToMedia(c, 0)).toBe(5)
    expect(playbackToMedia(c, 1)).toBe(4)
    expect(outputToMedia(c, 1, FPS)).toBe(4)
  })

  test('rateAt interpolates in log2', () => {
    const c = clip(0, 4, { rate: 1, curve: { preset: 'ramp-up', points: [{ at: 0, rate: 0.25 }, { at: 1, rate: 4 }] } })
    expect(rateAt(c, 0.5)).toBeCloseTo(1, 9)
    expect(rateAt(c, 0)).toBeCloseTo(0.25, 9)
  })

  test('a freeze on the last frame holds it', () => {
    const segs = clipSegments(clip(0, 6, undefined, [{ atSec: 6 - 1 / FPS, durationSec: 2 }]), FPS)
    const hold = segs.find((s) => s.rate === 0)!
    expect(hold.u0).toBeCloseTo(6 - 1 / FPS, 9)
    expect(segs[segs.length - 1].frames).toBe(1)
    expect(segs.reduce((n, s) => n + s.frames, 0)).toBe(144 + 48)
  })

  test('a freeze outside the trim is ignored', () => {
    const c = clip(1, 3, undefined, [{ atSec: 5, durationSec: 2 }])
    expect(isRetimed(c)).toBe(false)
    expect(total(c)).toBe(48)
  })

  test('mediaToOutput is outputToMedia inverse', () => {
    const c = clip(0, 5.2, hero())
    const len = total(c) / FPS
    for (let i = 0; i < 20; i++) {
      const t = (len * (i + 0.5)) / 20
      expect(mediaToOutput(c, outputToMedia(c, t, FPS), FPS)!).toBeCloseTo(t, 3)
    }
    expect(mediaToOutput(c, 6, FPS)).toBeNull()
  })

  test('splitSpeed gives each half its part of the curve', () => {
    const c = clip(0, 4, { rate: 1, curve: { preset: 'ramp-up', points: [{ at: 0, rate: 0.25 }, { at: 1, rate: 4 }] } })
    const [left, right] = splitSpeed(c, 0.5)
    expect(left!.curve!.points[left!.curve!.points.length - 1]).toEqual({ at: 1, rate: expect.closeTo(1, 9) })
    expect(right!.curve!.points[0]).toEqual({ at: 0, rate: expect.closeTo(1, 9) })
    expect(splitSpeed(clip(0, 4, { rate: 2 }), 0.3)).toEqual([{ rate: 2 }, { rate: 2 }])
  })
})
