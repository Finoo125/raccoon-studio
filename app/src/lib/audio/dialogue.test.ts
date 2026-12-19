import { describe, expect, it } from 'vitest'
import { dialogueLines, wordsForStretch } from './dialogue'

describe('wordsForStretch', () => {
  // The clip's words are its whole prompt's lines; a narrowed stretch holds fewer, and a voice's words must be
  // exactly what its sample says (the "As is" clone continues from them).
  it('keeps the words while the whole clip is kept', () => {
    expect(wordsForStretch('One more rep.', [0, 10.1], [0, 10.1])).toBe('One more rep.')
  })
  it('drops them once the stretch is narrowed', () => {
    expect(wordsForStretch('One more rep.', [0, 10.1], [1.2, 10.1])).toBe('')
    expect(wordsForStretch('One more rep.', [0, 10.1], [0, 6])).toBe('')
  })
})

describe('dialogueLines', () => {
  it("joins a prompt's <d> lines, language tags dropped", () => {
    expect(dialogueLines('[Shot 1] She lifts. <d>[English] One more rep.</d> He nods. <d>[English] Then we talk.</d>'))
      .toBe('One more rep. Then we talk.')
  })
  it('keeps a line without a language tag, and trims', () => {
    expect(dialogueLines('<d>  Hallo du. </d>')).toBe('Hallo du.')
  })
  it('is empty with no <d> or no prompt', () => {
    expect(dialogueLines('A quiet room.')).toBe('')
    expect(dialogueLines(undefined)).toBe('')
  })
})
