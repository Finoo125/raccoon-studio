import { describe, expect, test } from 'vitest'
import type { TransitionKind } from '@/types/movie'
import { XFADE_BLACK, XFADE_WHITE, xfadeFrame, type Frame } from './xfade-ref'

const W = 64
const H = 36
function solid(v: number): Frame {
  return { width: W, height: H, data: new Float32Array(W * H * 3).fill(v) }
}
/** A horizontal ramp, so moves and blurs are visible. */
function ramp(): Frame {
  const f = solid(0)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f.data.fill(x / (W - 1), (y * W + x) * 3, (y * W + x) * 3 + 3)
  return f
}
const at = (f: Frame, x: number, y: number) => f.data[(y * W + x) * 3]
const KINDS: TransitionKind[] = ['fade', 'fadeblack', 'fadewhite', 'wipeleft', 'slideleft', 'zoomin', 'circleopen', 'hblur']

describe('xfadeFrame (ffmpeg vf_xfade.c, progress 1 → 0)', () => {
  test.each(KINDS)('%s: progress 1 shows A, progress 0 shows B', (kind) => {
    const a = ramp()
    const b = solid(0.25)
    expect(at(xfadeFrame(kind, a, b, 1), W / 2, H / 2)).toBeCloseTo(at(a, W / 2, H / 2), 5)
    expect(at(xfadeFrame(kind, a, b, 0), W / 2, H / 2)).toBeCloseTo(0.25, 5)
  })

  test('fade at 0.5 is the mean', () => {
    expect(at(xfadeFrame('fade', solid(0.2), solid(0.8), 0.5), 3, 3)).toBeCloseTo(0.5, 6)
  })

  test('wipeleft at 0.5 splits at x = w/2 (x > z shows B)', () => {
    const out = xfadeFrame('wipeleft', solid(1), solid(0), 0.5)
    expect(at(out, W / 2, 0)).toBe(1)
    expect(at(out, W / 2 + 1, 0)).toBe(0)
  })

  test('fadeblack follows the source: at 0.5 it is 66% black, 34% B', () => {
    // mix(mix(A,bg,smoothstep(.8,1,p)), mix(bg,B,smoothstep(.2,1,p)), p) at p = .5
    const s2 = 0.375 * 0.375 * (3 - 2 * 0.375)
    const expected = 0.5 * XFADE_BLACK + 0.5 * (XFADE_BLACK * s2 + 1 * (1 - s2))
    expect(at(xfadeFrame('fadeblack', solid(1), solid(1), 0.5), 1, 1)).toBeCloseTo(expected, 6)
  })

  test('ffmpeg fades towards Y=0 black and Y=255 white, past video black and white', () => {
    expect(XFADE_BLACK).toBeCloseTo(-16 / 219, 9)
    expect(XFADE_WHITE).toBeCloseTo(239 / 219, 9)
  })

  test('slideleft at 0.5 shows A shifted left and B coming in from the right', () => {
    const a = ramp()
    const out = xfadeFrame('slideleft', a, solid(0.9), 0.5)
    expect(at(out, 0, 0)).toBeCloseTo(at(a, W / 2, 0), 6)
    expect(at(out, W - 1, 0)).toBeCloseTo(0.9, 6)
  })

  test('hblur at 0.5 averages a window that starts at x', () => {
    const out = xfadeFrame('hblur', ramp(), ramp(), 0.5)
    const size = 1 + Math.trunc((W / 2) * 1)
    let sum = 0
    for (let x = 0; x < size; x++) sum += x / (W - 1)
    expect(at(out, 0, 0)).toBeCloseTo(sum / size, 5)
  })

  test('zoomin at 0.75 magnifies the middle of A', () => {
    const out = xfadeFrame('zoomin', ramp(), solid(0), 0.75)
    expect(Math.abs(at(out, 0, H / 2) - 0.5)).toBeLessThan(Math.abs(at(ramp(), 0, H / 2) - 0.5))
  })

  test('circleopen opens from the centre', () => {
    const out = xfadeFrame('circleopen', solid(1), solid(0), 0.5)
    expect(at(out, W / 2, H / 2)).toBeLessThan(at(out, 0, 0))
  })
})
