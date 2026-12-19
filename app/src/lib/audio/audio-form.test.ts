import { describe, expect, it } from 'vitest'
import { newVoiceWith } from './audio-form'

describe('newVoiceWith (Film Studio voices round)', () => {
  it('reads ?voice=new with its fields, trimmed; nothing without it', () => {
    expect(newVoiceWith('?voice=new&name=Lena&description=%20warm%20low%20&line=Hi')).toEqual({ name: 'Lena', description: 'warm low', line: 'Hi' })
    expect(newVoiceWith('?voice=new')).toEqual({})
    expect(newVoiceWith('?embed=film')).toBeNull()
    expect(newVoiceWith('?voice=new&line=' + 'a'.repeat(3000))!.line).toHaveLength(2000)
  })
})
