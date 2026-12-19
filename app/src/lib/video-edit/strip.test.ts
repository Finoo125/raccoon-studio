import { describe, expect, test } from 'vitest'
import { stripCount } from './strip'

describe('timeline strips (part 6)', () => {
  test('one picture per ~70 px, rounded up to a power of two, at most 32', () => {
    expect([1, 70, 71, 300, 1000, 5000].map(stripCount)).toEqual([1, 1, 2, 8, 16, 32])
  })
})
