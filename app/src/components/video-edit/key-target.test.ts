import { describe, expect, test } from 'vitest'
import { keyStaysInControl } from './key-target'

const el = (tagName: string, type?: string, inDialog = false) => ({ tagName, type, closest: (s: string) => (inDialog && s.includes('dialog') ? {} : null) })

describe('which keys the editor leaves to a focused control (part 7 review)', () => {
  test('a switch or slider keeps its plain keys (Space toggles, arrows slide) but Ctrl+Z still undoes', () => {
    expect(keyStaysInControl(el('INPUT', 'checkbox'), false)).toBe(true)
    expect(keyStaysInControl(el('INPUT', 'range'), false)).toBe(true)
    expect(keyStaysInControl(el('INPUT', 'checkbox'), true)).toBe(false)
  })

  test('a typed field keeps every key, Ctrl+Z included', () => {
    expect(keyStaysInControl(el('INPUT', 'number'), true)).toBe(true)
    expect(keyStaysInControl(el('TEXTAREA'), false)).toBe(true)
  })

  test('inside a dialog every key stays there (Delete in the Export dialog never deletes a clip behind it)', () => {
    expect(keyStaysInControl(el('BUTTON', undefined, true), false)).toBe(true)
    expect(keyStaysInControl(el('INPUT', 'checkbox', true), true)).toBe(true)
  })

  test('a button, the page or nothing leaves the editor its keys', () => {
    expect(keyStaysInControl(el('BUTTON'), false)).toBe(false)
    expect(keyStaysInControl(null, false)).toBe(false)
  })
})
