import { describe, expect, it } from 'vitest'
import { contextBox, markCoversAll, maskBounds, maskToPaint, maskUndoKey, restorableMark } from './mask-area'
import type { KeyLike } from './canvas-keys'

const k = (key: string, over: Partial<KeyLike> = {}): KeyLike =>
  ({ key, ctrlKey: true, metaKey: false, altKey: false, target: { tagName: 'BODY', role: null, editable: false }, ...over })

describe('mask area', () => {
  it('finds the bounds of the painted pixels', () => {
    const px = new Uint8ClampedArray(4 * 3 * 4)
    px[(1 * 4 + 1) * 4 + 3] = 200 // (1,1)
    px[(2 * 4 + 2) * 4 + 3] = 1 // (2,2)
    expect(maskBounds(px, 4, 3)).toEqual({ x: 1, y: 1, w: 2, h: 2 })
    expect(maskBounds(new Uint8ClampedArray(4 * 3 * 4), 4, 3)).toBeNull()
  })
  // Invert on an empty mark: a whole-picture edit at the model's size (plan 2026-11-24-edit-mark-area, Review Focus 4),
  // not an area edit whose box is the whole picture.
  it('tells a mark that covers every pixel', () => {
    const px = new Uint8ClampedArray(4 * 2 * 2).fill(255)
    expect(markCoversAll(px)).toBe(true)
    px[3] = 0
    expect(markCoversAll(px)).toBe(false)
  })
  it('grows the box by 25% of its longer side, at least 192 px', () => {
    expect(contextBox({ x: 500, y: 500, w: 100, h: 40 }, { w: 2000, h: 3000 })).toEqual({ x: 308, y: 308, w: 484, h: 424 })
    expect(contextBox({ x: 400, y: 400, w: 1000, h: 200 }, { w: 3000, h: 3000 })).toEqual({ x: 150, y: 150, w: 1500, h: 700 })
  })
  it('clamps the box to the picture', () => {
    expect(contextBox({ x: 0, y: 10, w: 50, h: 50 }, { w: 150, h: 120 })).toEqual({ x: 0, y: 0, w: 150, h: 120 })
    expect(contextBox({ x: 0, y: 0, w: 2000, h: 3000 }, { w: 2000, h: 3000 })).toEqual({ x: 0, y: 0, w: 2000, h: 3000 })
  })
  it('turns a white-on-black mask image into brush paint', () => {
    expect([...maskToPaint(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]))]).toEqual([236, 72, 153, 255, 236, 72, 153, 0])
  })
  it('reads Ctrl+Z as undo and Ctrl+Shift+Z / Ctrl+Y as redo, only on the canvas', () => {
    expect(maskUndoKey(k('z'), false)).toBe('undo')
    expect(maskUndoKey(k('Z', { shiftKey: true } as Partial<KeyLike>), false)).toBe('redo')
    expect(maskUndoKey(k('y'), false)).toBe('redo')
    expect(maskUndoKey(k('z', { ctrlKey: false, metaKey: true }), false)).toBe('undo')
    expect(maskUndoKey(k('z', { ctrlKey: false }), false)).toBeNull()
    expect(maskUndoKey(k('z', { target: { tagName: 'TEXTAREA', role: null, editable: false } }), false)).toBeNull()
    expect(maskUndoKey(k('z'), true)).toBeNull()
  })

  // Spec part 2: Regenerate and Recent's reuse rerun an area edit on the same area.
  it('restores a prefilled job mark only on the picture it was made on', () => {
    const job = { qwenReferences: ['a.png', 'r.png'], editFrom: 'a.png', editWhere: 'area' as const, editMask: 'm.png', editGrow: 16, editSoft: 30 }
    expect(restorableMark(job)).toEqual({ image: 'a.png', mask: 'm.png', grow: 16, soft: 30 })
    expect(restorableMark({ ...job, qwenReferences: ['b.png'] })).toBeNull() // picture 1 moved on since
    expect(restorableMark({ ...job, editWhere: 'whole' })).toBeNull()
    expect(restorableMark({ ...job, editMask: undefined })).toBeNull()
    expect(restorableMark({ ...job, editChip: 'sheet' })).toBeNull()
    expect(restorableMark({ ...job, editFrom: undefined })).toBeNull()
    expect(restorableMark({ ...job, editGrow: undefined, editSoft: undefined })).toEqual({ image: 'a.png', mask: 'm.png', grow: 8, soft: 12 })
    expect(restorableMark({ ...job, editSoft: 48 })?.soft).toBe(30) // saved before the menu stopped at 30
    expect(restorableMark({ ...job, editSoft: 24 })?.soft).toBe(20)
  })
})
