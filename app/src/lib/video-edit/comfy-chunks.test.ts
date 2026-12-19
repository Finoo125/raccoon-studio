import { describe, expect, test } from 'vitest'
import { chunkPlan, sliceTimes } from './comfy-chunks'

describe('ComfyUI work in chunks (part 7)', () => {
  test('chunks start on even frames; with RIFE each but the last loads one frame more and keeps 1.5x its own', () => {
    expect(chunkPlan(300, 120, 1.5)).toEqual([
      { skip: 0, cap: 121, keep: 180 },
      { skip: 120, cap: 121, keep: 180 },
      { skip: 240, cap: 60, keep: null },
    ])
    expect(chunkPlan(300, 121, 1.5)[1]).toEqual({ skip: 120, cap: 121, keep: 180 })
  })

  test('without RIFE chunks do not overlap and keep everything', () => {
    expect(chunkPlan(300, 120, null)).toEqual([
      { skip: 0, cap: 120, keep: null },
      { skip: 120, cap: 120, keep: null },
      { skip: 240, cap: 60, keep: null },
    ])
  })

  test('a video under one chunk is one chunk', () => {
    expect(chunkPlan(50, 120, 1.5)).toEqual([{ skip: 0, cap: 50, keep: null }])
  })

  test('at a ratio that is no whole number of frames (30 → 48) each chunk keeps what keeps the whole in step', () => {
    // 100 source frames at 1.6x make 160; chunks of 30: keeps 48, 48, 48, then the rest (16 + whatever RIFE adds).
    const plan = chunkPlan(100, 30, 1.6)
    expect(plan.map((c) => c.keep)).toEqual([48, 48, 48, null])
    // Chunks of 34 (even): 34 × 1.6 = 54.4, so 54 then 55; the fraction never accumulates.
    expect(chunkPlan(95, 35, 1.6).map((c) => c.keep)).toEqual([54, 55, null])
  })

  test('the last chunk reads to the end of the file (a probe one frame short dropped the final frame)', () => {
    expect(sliceTimes({ skip: 240, cap: 30, keep: null }, 24, true)).toEqual({ startSec: 239.5 / 24, durationSec: 0 })
  })

  test('a probe of 0 frames is one whole chunk, not none (none failed as "could not be joined")', () => {
    expect(chunkPlan(0, 96, 1.5)).toEqual([{ skip: 0, cap: 0, keep: null }])
  })

  test("a chunk's time slice takes exactly its frames (half a frame of margin each side)", () => {
    expect(sliceTimes({ skip: 0, cap: 121, keep: 180 }, 24)).toEqual({ startSec: 0, durationSec: 121 / 24 })
    expect(sliceTimes({ skip: 120, cap: 121, keep: 180 }, 24)).toEqual({ startSec: 119.5 / 24, durationSec: 121 / 24 })
  })
})
