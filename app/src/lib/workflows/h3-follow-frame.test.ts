import { describe, it, expect } from 'vitest'
import { h3ViggleFollowPrompt, viggleCardProblem, viggleClipProblem, viggleFrames, viggleSize } from './h3-follow-frame'

// Viggle Remake's node takes 90–345 frames (17n+5) and a short edge of 480–736 in steps of 32 (spec 2026-11-30 part 3).
describe('Viggle Remake limits', () => {
  it('renders the edit\'s own frame count, between 90 and 345', () => {
    expect(viggleFrames(124)).toBe(124)
    expect(viggleFrames(360)).toBe(345)
    expect(viggleFrames(362)).toBeNull()
    expect(viggleFrames(89)).toBeNull()
    expect(viggleFrames(400)).toBeNull()
  })
  it('says why a clip does not fit', () => {
    expect(viggleClipProblem(124)).toBeNull()
    expect(viggleClipProblem(362)).toBe('Up to 14 s with Viggle; Standard takes longer clips')
    expect(viggleClipProblem(400)).toBe('Up to 14 s with Viggle; Standard takes longer clips')
    expect(viggleClipProblem(80)).toBe('Viggle needs at least 3.75 s')
  })
  it('is offered from 24 GB (the starter table\'s 0.5 GB slack) and on an unknown card', () => {
    expect(viggleCardProblem(16)).toBe('Needs a 24 GB card for now')
    expect(viggleCardProblem(23.6)).toBeNull()
    expect(viggleCardProblem(32)).toBeNull()
    expect(viggleCardProblem(null)).toBeNull()
  })
  it('renders at a short edge of 480–736 in steps of 32, the long edge from the aspect', () => {
    expect(viggleSize({ w: 864, h: 480 })).toEqual({ w: 864, h: 480 })
    expect(viggleSize({ w: 448, h: 800 })).toEqual({ w: 480, h: 864 })
    expect(viggleSize({ w: 608, h: 1056 })).toEqual({ w: 608, h: 1056 })
    expect(viggleSize({ w: 768, h: 768 })).toEqual({ w: 736, h: 736 })
  })
})

describe('h3ViggleFollowPrompt', () => {
  it('writes the six sections around the words, ending on the last frame\'s time', () => {
    const p = h3ViggleFollowPrompt('her hoodie is a red leather jacket.', 124)
    const at = ['subject_definitions:', 'summary:', 'retention_analysis:', 'detailed_description:', 'overall_soundscape:', 'non_diegetic_music:']
      .map((s) => p.indexOf(s))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(p).toContain('The target video is an edited version of <Video 1>: her hoodie is a red leather jacket, from the very first frame')
    expect(p).toContain('[Shot 1] From 00:00.000 to 00:05.125,')
    expect(p).not.toContain('jacket.,')
  })
})
