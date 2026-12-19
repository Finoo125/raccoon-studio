import { describe, expect, it } from 'vitest'
import { parseMaxVolume, sampleProblem, MAX_SAMPLE_S } from './voices'

describe('a silent sample (a muted mic, the wrong input)', () => {
  it('is refused by its loudest moment', () => {
    expect(sampleProblem(10, -62.5)).toMatch(/silent/)
    expect(sampleProblem(10, -12)).toBeNull()
    expect(sampleProblem(2, -12)).toMatch(/Too short/)
  })
  it("reads ffmpeg's volumedetect", () => {
    expect(parseMaxVolume('[Parsed_volumedetect_0 @ 000001] mean_volume: -28.7 dB\n[Parsed_volumedetect_0 @ 000001] max_volume: -9.9 dB')).toBe(-9.9)
    expect(parseMaxVolume('max_volume: -inf dB')).toBe(-Infinity)
    expect(parseMaxVolume('nothing here')).toBeNull()
  })
})

describe('sampleProblem', () => {
  it('refuses less than 3 s of speech', () => {
    expect(sampleProblem(2.5)).toBe('Too short: use at least 3 s of speech.')
  })
  it('takes a normal sample, and a long one (trimmed to 30 s)', () => {
    expect(sampleProblem(10)).toBeNull()
    expect(sampleProblem(45)).toBeNull()
    expect(MAX_SAMPLE_S).toBe(30)
  })
})
