import { describe, expect, it } from 'vitest'
import { linePrefill, rolesFollowSounds, voicePrefill } from './h3-handoff'

describe('voicePrefill', () => {
  it('puts the voice into reference mode as a timbre reference', () => {
    expect(voicePrefill({ h3Sample: 'voices/v1-h3.wav' })).toEqual({
      workflowId: 'minimax-h3',
      params: { mode: 'ref2v', refAudios: ['voices/v1-h3.wav'], refAudioRoles: [{ kind: 'voice' }] },
    })
  })
})

describe('rolesFollowSounds', () => {
  it("drops the form's old sound roles when new sounds arrive without any (a role belongs to its file)", () => {
    expect(rolesFollowSounds({ refAudios: ['a.wav'] })).toEqual({ refAudios: ['a.wav'], refAudioRoles: undefined })
    expect('refAudioRoles' in rolesFollowSounds({ refAudios: ['a.wav'] })).toBe(true)
  })
  it('keeps roles that come with the sounds, and leaves a prefill without sounds alone', () => {
    expect(rolesFollowSounds({ refAudios: ['a.wav'], refAudioRoles: [{ kind: 'voice' }] }))
      .toEqual({ refAudios: ['a.wav'], refAudioRoles: [{ kind: 'voice' }] })
    expect(rolesFollowSounds({ prompt: 'x' })).toEqual({ prompt: 'x' })
  })
})

describe('linePrefill', () => {
  const take = { input: 'voices/lines/x.wav', seconds: 5.6, words: 'Then we talk.', language: 'English' as const }

  it('makes the clip the line plus 1.5 s, rounded up', () => {
    const p = linePrefill(take)
    if ('problem' in p) throw new Error(p.problem)
    expect(p.params.durationSeconds).toBe(8)
    expect(p.params.mode).toBe('ref2v')
    expect(p.params.refAudios).toEqual(['voices/lines/x.wav'])
    expect(p.params.refAudioRoles).toEqual([{ kind: 'line', words: 'Then we talk.', language: 'English' }])
    expect(p.params.refImages).toBeUndefined()
  })

  it('brings the character picture along', () => {
    const p = linePrefill(take, 'mara.png')
    if ('problem' in p) throw new Error(p.problem)
    expect(p.params.refImages).toEqual(['mara.png'])
  })

  it('refuses a line H3 would cut (over 13.5 s)', () => {
    const p = linePrefill({ ...take, seconds: 14 })
    expect('problem' in p && p.problem).toMatch(/13\.5 s/)
  })
})
