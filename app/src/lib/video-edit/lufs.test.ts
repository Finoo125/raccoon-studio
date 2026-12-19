import { describe, expect, test } from 'vitest'
import { lufsFromMeanSquare, shortTermLufs } from './lufs'

// K-weighting lifts 997 Hz by 0.691 dB: a full-scale sine's mean square (0.5) as the K-weighted chain measures it.
const fullScaleSine = 0.5 * 10 ** 0.0691

describe('loudness (BS.1770, part 7)', () => {
  test('a full-scale 997 Hz sine on one channel reads −3.01 LUFS, on both 0', () => {
    expect(lufsFromMeanSquare([fullScaleSine, 0])!).toBeCloseTo(-3.01, 1)
    expect(lufsFromMeanSquare([fullScaleSine, fullScaleSine])!).toBeCloseTo(0, 1)
  })

  test('silence reads null', () => {
    expect(lufsFromMeanSquare([0, 0])).toBeNull()
  })

  test('short-term loudness averages the last 3 s of blocks, power-wise', () => {
    const quiet = fullScaleSine / 100 // −20 LU
    const blocks = [
      { t: 0, ms: [fullScaleSine, fullScaleSine] as [number, number] }, // older than 3 s: left out
      { t: 2, ms: [quiet, quiet] as [number, number] },
      { t: 4, ms: [quiet, quiet] as [number, number] },
    ]
    expect(shortTermLufs(blocks, 4.5)!).toBeCloseTo(-20, 1)
    expect(shortTermLufs([], 4.5)).toBeNull()
  })
})
