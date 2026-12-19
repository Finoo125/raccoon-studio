import { describe, expect, test } from 'vitest'
import { trimModeAt } from './trim-mode'

describe('trimModeAt (what a drag does, by where it starts)', () => {
  test('the outer 4 px of an edge that touches a neighbour roll the cut', () => {
    expect(trimModeAt(2, 200, 'left', false)).toBe('roll')
    expect(trimModeAt(197, 200, 'right', false)).toBe('roll')
  })
  test('up to 10 px in from an edge is a ripple trim', () => {
    expect(trimModeAt(6, 200, 'left', false)).toBe('ripple-start')
    expect(trimModeAt(2, 200, null, false)).toBe('ripple-start')
    expect(trimModeAt(193, 200, 'right', false)).toBe('ripple-end')
    expect(trimModeAt(199, 200, null, false)).toBe('ripple-end')
  })
  test('the middle moves the clip, or slips it with Alt', () => {
    expect(trimModeAt(100, 200, null, false)).toBe('move')
    expect(trimModeAt(100, 200, 'left', true)).toBe('slip')
  })
  test('a narrow clip keeps a middle to grab', () => {
    expect(trimModeAt(12, 24, null, false)).toBe('move')
    expect(trimModeAt(1, 24, null, false)).toBe('ripple-start')
  })
})
