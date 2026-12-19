import { describe, expect, test } from 'vitest'
import { channelStats, fitMatch } from './colour-match'

/** RGB bytes from a per-pixel function over n pixels. */
const pixels = (n: number, f: (i: number) => [number, number, number]) => {
  const out = new Uint8Array(n * 3)
  for (let i = 0; i < n; i++) out.set(f(i), i * 3)
  return out
}
const ramp = pixels(256, (i) => [i, (i * 7) % 256, 255 - i])

describe('colour match', () => {
  test('stats of a flat frame have zero spread', () => {
    const s = channelStats(pixels(100, () => [10, 20, 30]))
    expect(s.mean).toEqual([10, 20, 30])
    expect(s.std).toEqual([0, 0, 0])
  })

  test('matching a frame to itself is the identity', () => {
    const m = fitMatch(channelStats(ramp), channelStats(ramp))
    expect(m).toEqual({ gain: [1, 1, 1], offset: [0, 0, 0] })
  })

  test('a darker copy is matched back', () => {
    const darker = pixels(256, (i) => [Math.round(ramp[i * 3] / 2), Math.round(ramp[i * 3 + 1] / 2), Math.round(ramp[i * 3 + 2] / 2)])
    const m = fitMatch(channelStats(ramp), channelStats(darker))
    for (const c of [0, 1, 2]) {
      expect(m.gain[c]).toBeCloseTo(2, 1)
      expect(Math.abs(m.offset[c])).toBeLessThan(1.5)
    }
  })

  test('gain stays within 0.5..2; a flat target only shifts', () => {
    const flat = pixels(256, () => [100, 100, 100])
    expect(fitMatch(channelStats(ramp), channelStats(flat)).gain).toEqual([1, 1, 1])
    const faint = pixels(256, (i) => [100 + (i % 4), 100, 100])
    expect(fitMatch(channelStats(ramp), channelStats(faint)).gain[0]).toBe(2)
  })
})
