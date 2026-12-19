import { describe, expect, it } from 'vitest'
import { h3LineName } from './voice-files'

describe('h3LineName', () => {
  it('names the same take the same way, so a second send overwrites its copy', () => {
    const a = h3LineName('audio/GenerateAudio/2026-12-06/120000-anna_00001_.flac')
    expect(a).toMatch(/^[0-9a-f]{16}\.wav$/)
    expect(h3LineName('audio/GenerateAudio/2026-12-06/120000-anna_00001_.flac')).toBe(a)
    expect(h3LineName('audio\\GenerateAudio\\2026-12-06\\120000-anna_00001_.flac')).toBe(a)
  })
  it('names another take differently', () => {
    expect(h3LineName('audio/GenerateAudio/2026-12-06/120000-anna_00002_.flac'))
      .not.toBe(h3LineName('audio/GenerateAudio/2026-12-06/120000-anna_00001_.flac'))
  })
})
