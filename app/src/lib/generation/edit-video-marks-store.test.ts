import { describe, it, expect, beforeEach } from 'vitest'
import { useEditVideoMarks, trackFresh, markOpen } from './edit-video-marks-store'
import { keysSignature, MAX_MARK_KEYS, type MarkKey } from '@/lib/video/edit-marks'

const key = (frame: number, mask = `m${frame}.png`): MarkKey => ({ frame, image: `f${frame}.png`, mask })
const store = () => useEditVideoMarks.getState()
const size = { w: 608, h: 1056 }

beforeEach(() => useEditVideoMarks.setState(useEditVideoMarks.getInitialState(), true))

describe('useEditVideoMarks', () => {
  it('starts with Follow it on and the video defaults', () => {
    expect(store()).toMatchObject({ follow: true, grow: 16, soft: 12, keys: [], track: null, following: false })
  })

  it('a different clip clears the keys and the track', () => {
    store().setClip('a.mp4')
    store().putKey(key(0), 'a.mp4')
    store().setTrack({ file: 't.mkv [output]', overlay: '/o', shares: [], signature: 's' })
    store().setClip('a.mp4')
    expect(store().keys).toHaveLength(1)
    store().setClip('b.mp4')
    expect(store().keys).toEqual([])
    expect(store().track).toBeNull()
  })

  it('replaces a key on the same frame and refuses one past the limit', () => {
    store().setClip('a.mp4')
    store().putKey(key(5, 'one.png'), 'a.mp4')
    store().putKey(key(5, 'two.png'), 'a.mp4')
    expect(store().keys).toEqual([key(5, 'two.png')])
    for (let f = 10; f < 10 + MAX_MARK_KEYS; f++) store().putKey(key(f), 'a.mp4')
    expect(store().keys).toHaveLength(MAX_MARK_KEYS)
    store().removeKey(5, 'a.mp4')
    expect(store().keys.some((k) => k.frame === 5)).toBe(false)
  })

  // Review 2026-11-29 #1: strokes on an open frame are no key yet, so Generate must know a frame is open.
  it('a frame is open only on the clip it was opened on', () => {
    store().setClip('a.mp4')
    expect(markOpen(store())).toBe(false)
    store().set({ open: { file: 'a.mp4', frame: 12 } })
    expect(markOpen(store())).toBe(true)
    store().setClip('b.mp4')
    expect(markOpen(store())).toBe(false)
  })

  it('a track is fresh only while the keys, the follow switch and the clip are the ones it was made from', () => {
    store().setClip('a.mp4')
    store().putKey(key(0), 'a.mp4')
    store().setTrack({ file: 't.mkv [output]', overlay: '/o', shares: [], signature: keysSignature(store().keys, true, 'a.mp4', size) })
    expect(trackFresh(store(), size)).toBe(true)
    expect(trackFresh(store(), { w: 736, h: 1280 })).toBe(false)
    store().putKey(key(0, 'changed.png'), 'a.mp4')
    expect(trackFresh(store(), size)).toBe(false)
  })

  // Review 2026-11-29, deferred minor: a key is saved after an awaited upload, and the History can move meanwhile.
  it('a key saved for another clip lands nowhere', () => {
    store().setClip('b.mp4')
    store().putKey(key(3), 'a.mp4')
    expect(store().keys).toEqual([])
    store().putKey(key(3), 'b.mp4')
    store().removeKey(3, 'a.mp4')
    expect(store().keys).toEqual([key(3)])
  })
})
