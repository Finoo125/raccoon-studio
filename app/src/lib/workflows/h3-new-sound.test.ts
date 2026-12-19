import { describe, it, expect } from 'vitest'
import { h3NewSoundPrompt, h3SoundFrames } from './h3-new-sound'

describe('New sound frames', () => {
  it('snaps the clip UP to the 17k+5 grid, so the new sound covers the whole clip', () => {
    expect(h3SoundFrames(124)).toBe(124)
    expect(h3SoundFrames(120)).toBe(124)
    expect(h3SoundFrames(125)).toBe(141)
  })
  it("caps at H3's 362 frames; a clip over 15.5 s is refused, as every edit", () => {
    expect(h3SoundFrames(363)).toBe(362)
    expect(h3SoundFrames(372)).toBe(362)
    expect(h3SoundFrames(373)).toBeNull()
    expect(h3SoundFrames(4)).toBeNull()
  })
})

describe('New sound prompt', () => {
  it("writes H3's own sound fields, N/A for an empty one", () => {
    expect(h3NewSoundPrompt({ sounds: 'rain', music: '' })).toBe('overall_soundscape: rain\nnon_diegetic_music: N/A')
    expect(h3NewSoundPrompt({ sounds: '  ', music: 'upbeat city pop' })).toBe('overall_soundscape: N/A\nnon_diegetic_music: upbeat city pop')
  })
  it('puts a picture description first when there is one', () => {
    expect(h3NewSoundPrompt({ sounds: 'rain', music: '', scene: 'A street.' }).split('\n')[0]).toBe('integrated_multimodal_description: A street.')
  })
})
