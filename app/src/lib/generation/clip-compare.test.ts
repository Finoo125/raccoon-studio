import { describe, it, expect } from 'vitest'
import { beforeTime, cutFromHandles, needsResync } from './clip-compare'

describe('Before / After for clips', () => {
  it('Before stands at the same moment, shifted by where a cut step starts in its parent', () => {
    expect(beforeTime(2, 3.5)).toBe(5.5)
    expect(beforeTime(2)).toBe(2)
  })

  it('re-seeks Before only once it has drifted more than 0.08 s', () => {
    expect(needsResync(2, 5.5, 3.5)).toBe(false)
    expect(needsResync(2, 5.55, 3.5)).toBe(false)
    expect(needsResync(2, 5.7, 3.5)).toBe(true)
    expect(needsResync(2, 1.8)).toBe(true)
  })
})

describe('cutFromHandles', () => {
  it('gives the start and a length an edit renders in full', () => {
    expect(cutFromHandles(3.5, 13)).toEqual({ startSec: 3.5, frames: 226 }) // 9.5 s = 228 frames → 226
    expect(cutFromHandles(0, 40)).toEqual({ startSec: 0, frames: 362 })
  })

  it('is null for a part too short to edit', () => {
    expect(cutFromHandles(1, 1.1)).toBeNull()
    expect(cutFromHandles(5, 5)).toBeNull()
  })
})
