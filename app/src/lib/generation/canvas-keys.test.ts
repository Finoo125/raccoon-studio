import { describe, expect, it } from 'vitest'
import { canvasShortcut, type KeyLike } from './canvas-keys'

const k = (key: string, over: Partial<KeyLike> = {}): KeyLike =>
  ({ key, ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'BODY', role: null, editable: false }, ...over })

describe('canvasShortcut', () => {
  it('acts on a plain key on the page', () => {
    expect(canvasShortcut(k(' '), false)).toBe(true)
    expect(canvasShortcut(k('Enter'), false)).toBe(true)
    expect(canvasShortcut(k('c'), false)).toBe(true)
  })
  it('never with Ctrl, Cmd or Alt (Ctrl+Enter is Generate, Ctrl+C is copy)', () => {
    expect(canvasShortcut(k('Enter', { ctrlKey: true }), false)).toBe(false)
    expect(canvasShortcut(k('c', { metaKey: true }), false)).toBe(false)
    expect(canvasShortcut(k('ArrowLeft', { altKey: true }), false)).toBe(false)
  })
  it('never while a dialog is open', () => expect(canvasShortcut(k('Escape'), true)).toBe(false))
  it('never while typing', () => {
    expect(canvasShortcut(k('c', { target: { tagName: 'TEXTAREA', role: null, editable: false } }), false)).toBe(false)
    expect(canvasShortcut(k('ArrowRight', { target: { tagName: 'INPUT', role: null, editable: false } }), false)).toBe(false)
    expect(canvasShortcut(k('h', { target: { tagName: 'DIV', role: null, editable: true } }), false)).toBe(false)
  })
  it('leaves Space and Enter to a focused button or switch', () => {
    expect(canvasShortcut(k(' ', { target: { tagName: 'BUTTON', role: null, editable: false } }), false)).toBe(false)
    expect(canvasShortcut(k('Enter', { target: { tagName: 'DIV', role: 'switch', editable: false } }), false)).toBe(false)
    expect(canvasShortcut(k('ArrowRight', { target: { tagName: 'BUTTON', role: null, editable: false } }), false)).toBe(true)
  })
})
