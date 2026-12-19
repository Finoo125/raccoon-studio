import { describe, expect, test, vi } from 'vitest'
import path from 'path'
import { followsExport, leaveToFilm, outputRelative, unsavedReason } from './film-messages'

describe('outputRelative', () => {
  const root = path.resolve('/comfy/output')
  test('a file under the output folder, with forward slashes', () => {
    expect(outputRelative(path.join(root, 'video', 'VideoEditing', 'x.mp4'), root)).toBe('video/VideoEditing/x.mp4')
  })
  test('a file elsewhere, or no folder known: null', () => {
    expect(outputRelative(path.resolve('/elsewhere/x.mp4'), root)).toBeNull()
    expect(outputRelative(path.join(root, 'x.mp4'), null)).toBeNull()
  })
})

describe('leaving for Film Studio (review findings 3 and 4)', () => {
  const sync = (more = {}) => ({ dirty: false, failed: false, conflict: false, ...more })
  test('why the cut is not saved: a conflict, a failed or a pending save; nothing once saved', () => {
    expect(unsavedReason(sync({ conflict: true }))).toMatch(/another window/)
    expect(unsavedReason(sync({ failed: true }))).toMatch(/Not saved/)
    expect(unsavedReason(sync({ dirty: true }))).toMatch(/Not saved/)
    expect(unsavedReason(sync())).toBeNull()
  })
  test('posts only after the save, and only when it saved', async () => {
    const said: string[] = []
    const flush = async () => { said.push('flush') }
    const post = vi.fn(() => { said.push('post') })
    expect(await leaveToFilm({ film: 'done' }, flush, () => null, post)).toBeNull()
    expect(said).toEqual(['flush', 'post'])
    expect(await leaveToFilm({ film: 'done' }, flush, () => 'Not saved yet', post)).toBe('Not saved yet')
    expect(post).toHaveBeenCalledTimes(1)
    expect(await leaveToFilm({ film: 'done' }, async () => { throw new Error('x') }, () => null, post)).toMatch(/Not saved/)
    expect(post).toHaveBeenCalledTimes(1)
  })
})
describe('followsExport (review finding 6)', () => {
  test('the dialog open, or an export running where Film Studio waits for it; not otherwise', () => {
    expect(followsExport(true, false, false)).toBe(true)
    expect(followsExport(false, true, true)).toBe(true)
    expect(followsExport(false, false, true)).toBe(false)
    expect(followsExport(false, true, false)).toBe(false)
  })
})
