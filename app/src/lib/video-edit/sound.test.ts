import { describe, expect, test } from 'vitest'
import { fromDb, gainAt, lineExpr, planLine, scaleLine, toDb } from './sound'

describe('the volume line', () => {
  test('gainAt interpolates between points and holds the ends', () => {
    const line = [{ t: 1, gain: 1 }, { t: 3, gain: 0.5 }]
    expect(gainAt(line, 0.8, 0)).toBe(1)
    expect(gainAt(line, 0.8, 2)).toBeCloseTo(0.75, 12)
    expect(gainAt(line, 0.8, 9)).toBe(0.5)
  })

  test('an empty line is the clip\'s volume', () => {
    expect(gainAt([], 0.8, 2)).toBe(0.8)
    expect(planLine(undefined, 0, 4)).toEqual([])
    expect(planLine([], 0, 4)).toEqual([])
  })

  test('a volume line is cut to the clip, with its value at the edges', () => {
    const points = [{ atSec: 1, gain: 0.5 }, { atSec: 3, gain: 1 }]
    expect(planLine(points, 2, 2)).toEqual([{ t: 0, gain: 0.75 }, { t: 1, gain: 1 }, { t: 2, gain: 1 }])
  })

  test('a trim that leaves no point inside plays the interpolated values', () => {
    const points = [{ atSec: 0, gain: 0 }, { atSec: 10, gain: 1 }]
    expect(planLine(points, 4, 2)).toEqual([{ t: 0, gain: 0.4 }, { t: 2, gain: 0.6 }])
  })

  test('dB and gain convert both ways', () => {
    expect(toDb(fromDb(-6))).toBeCloseTo(-6, 12)
    expect(fromDb(0)).toBe(1)
    expect(toDb(0)).toBe(-Infinity)
  })

  test('lineExpr evaluates to gainAt everywhere', () => {
    const line = [{ t: 0, gain: 1 }, { t: 0.5, gain: 1 }, { t: 1.5, gain: 0.25 }, { t: 2, gain: 0.8 }, { t: 3.2, gain: 0.8 }]
    const expr = lineExpr(line)
    const clip = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
    const f = new Function('t', 'clip', `return ${expr}`) as (t: number, c: typeof clip) => number
    for (let i = 0; i <= 200; i++) {
      const t = -0.2 + (i / 200) * 3.6
      expect(f(t, clip)).toBeCloseTo(gainAt(line, 1, t), 9)
    }
    expect(lineExpr([{ t: 0, gain: 0.5 }, { t: 2, gain: 0.5 }])).not.toContain('clip(') // flat: no segment terms
  })

  test('scaleLine halves every gain for 1 → 0.5', () => {
    expect(scaleLine([{ atSec: 0, gain: 1 }, { atSec: 2, gain: 0.4, duck: true }], 1, 0.5))
      .toEqual([{ atSec: 0, gain: 0.5 }, { atSec: 2, gain: 0.2, duck: true }])
  })
})
