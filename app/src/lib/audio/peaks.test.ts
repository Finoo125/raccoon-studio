import { describe, expect, it } from 'vitest'
import { peaksOf } from './peaks'

describe('peaksOf', () => {
  it('gives the loudest sample of each bar, exactly `bars` of them', () => {
    const sine = Float32Array.from({ length: 48000 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48000))
    const p = peaksOf(sine, 60)
    expect(p).toHaveLength(60)
    for (const v of p) expect(v).toBeCloseTo(0.5, 2)
  })
  it('reads silence as zero and a lone click where it is', () => {
    const s = new Float32Array(1000)
    s[999] = -0.8
    const p = peaksOf(s, 10)
    expect(p.slice(0, 9).every((v) => v === 0)).toBe(true)
    expect(p[9]).toBeCloseTo(0.8)
  })
  it('handles fewer samples than bars', () => {
    expect(peaksOf(Float32Array.from([0.2, -0.4]), 4)).toHaveLength(4)
    expect(peaksOf(new Float32Array(0), 3)).toEqual([0, 0, 0])
  })
})
