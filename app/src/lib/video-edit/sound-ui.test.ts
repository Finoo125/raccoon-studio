import { describe, expect, test } from 'vitest'
import { gainToY, peakRange, pointAt, waveformPath, yToGain } from './sound-ui'
import { fromDb, toDb } from './sound'

describe('the waveform (part 6)', () => {
  test('24,000 peaks draw as one path with a bar each', () => {
    const peaks = Array.from({ length: 24000 }, (_, i) => i % 256)
    const d = waveformPath(peaks, 40)
    expect(d.match(/M/g)).toHaveLength(24000)
    // Bar 0 (peak 0) is the 1-unit minimum, centred; bar 255 fills the lane less its 3-unit margins.
    expect(d.startsWith('M0.15 19.5h0.7v1h-0.7z')).toBe(true)
    expect(d).toContain('M255.15 3h0.7v34h-0.7z')
  })
})

describe('the volume line on the timeline', () => {
  test('0 dB sits a sixth of the way down', () => {
    expect(gainToY(1, 36)).toBeCloseTo(6, 9)
    expect(gainToY(fromDb(6), 36)).toBeCloseTo(0, 9)
  })

  test('−30 dB and silence are the bottom', () => {
    expect(gainToY(fromDb(-30), 36)).toBeCloseTo(36, 9)
    expect(gainToY(fromDb(-50), 36)).toBe(36)
    expect(gainToY(0, 36)).toBe(36)
  })

  test('y and gain round-trip within 0.01 dB', () => {
    for (const db of [-29, -12, -6, 0, 3, 5.9]) expect(toDb(yToGain(gainToY(fromDb(db), 40), 40))).toBeCloseTo(db, 2)
    expect(yToGain(-5, 40)).toBeCloseTo(fromDb(6), 9) // above the top: +6 dB at most
  })

  test('pointAt finds the drawn point under the pointer', () => {
    const pts = [{ x: 10, y: 10 }, { x: 50, y: 20 }]
    expect(pointAt(pts, 52, 18)).toBe(1)
    expect(pointAt(pts, 30, 15)).toBeNull()
  })

  test("a long sound's waveform is sliced by its own bucket rate", () => {
    // 4000 peaks for a 200 s file (the route caps the count): 20 a second, not 40.
    expect(peakRange(4000, 200, 100, 150)).toEqual([2000, 3000])
    expect(peakRange(400, 10, 0, 10)).toEqual([0, 400])
  })
})
