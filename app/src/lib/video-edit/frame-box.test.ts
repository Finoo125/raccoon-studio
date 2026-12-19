import { describe, expect, test } from 'vitest'
import { centredCrop, frameBox, followOffset } from './frame-box'

describe('frameBox (ffmpeg scale force_original_aspect_ratio + pad/crop)', () => {
  test('fit: a 832×1216 portrait clip in 1280×720 is pillarboxed, sizes even', () => {
    // av_rescale(720, 832, 1216) = 493 → 492 (divisible by 2); pad x = (1280-492)/2 = 394
    expect(frameBox('fit', 832, 1216, 1280, 720)).toEqual({ dw: 492, dh: 720, ox: 394, oy: 0 })
  })

  test('fit: a wider clip is letterboxed', () => {
    // 800×544 into 1280×720: tmp_h = av_rescale(1280, 544, 800) = 870 → min 720; tmp_w = av_rescale(720, 800, 544) = 1059 → 1058
    expect(frameBox('fit', 800, 544, 1280, 720)).toEqual({ dw: 1058, dh: 720, ox: 110, oy: 0 })
  })

  test('fill: the clip covers the frame and is cropped in the middle', () => {
    // 832×1216 into 1280×720: w = max(493, 1280) = 1280, h = max(1871, 720) = 1871; crop y = (1871-720)/2 = 575.5,
    // which ffmpeg's crop rounds half to even (576), then keeps even. Measured: the export crops at 576 (43 dB vs 27 at 574).
    expect(frameBox('fill', 832, 1216, 1280, 720)).toEqual({ dw: 1280, dh: 1871, ox: 0, oy: -576 })
  })

  test('same shape fills exactly', () => {
    expect(frameBox('fit', 1920, 1080, 1280, 720)).toEqual({ dw: 1280, dh: 720, ox: 0, oy: 0 })
    expect(frameBox('fill', 1920, 1080, 1280, 720)).toEqual({ dw: 1280, dh: 720, ox: 0, oy: 0 })
  })
})

describe('followOffset (part 4)', () => {
  const follow = { axis: 'x' as const, line: [{ t: 0, gain: 0 }, { t: 4, gain: 101.7 }] }
  test('followOffset clamps, floors and stays even', () => {
    expect(followOffset(follow, 2, 1480, 1280)).toBe(50)
    expect(followOffset(follow, 1, 1480, 1280)).toBe(24)
    expect(followOffset({ ...follow, line: [{ t: 0, gain: -40 }] }, 0, 1480, 1280)).toBe(0)
    expect(followOffset({ ...follow, line: [{ t: 0, gain: 999 }] }, 0, 1480, 1280)).toBe(200)
  })
})

describe('centredCrop (part 4)', () => {
  test("a centred crop is the largest window of the frame's shape", () => {
    expect(centredCrop(1920, 1080, 1280, 720)).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    const c = centredCrop(800, 544, 720, 1280)
    expect([c.y, c.h]).toEqual([0, 1])
    expect(c.w * 800 / 544).toBeCloseTo(720 / 1280, 9)
    expect(c.x).toBeCloseTo((1 - c.w) / 2, 9)
  })
})
