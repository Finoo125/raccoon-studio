import { describe, it, expect } from 'vitest'
import { h3EditSize } from '@/lib/workflows/minimax-h3'
import { lostEverywhere, EDIT_VIDEO_GROW_DEFAULT, EDIT_VIDEO_SOFT_DEFAULT, coverCrop, frameAt, keysSignature, lostRuns, markJobFields, overlayUrlFor, withMarkedArea, keyFromExport, lostSummary, paintFromGrey, restorableVideoMark, type MarkKey, type MarkTrack } from './edit-marks'
import type { VideoGenerationParams } from '@/types/video-workflow'

const keys: MarkKey[] = [
  { frame: 0, image: 'edit-frame-a.png', mask: 'edit-mask-a.png' },
  { frame: 57, image: 'edit-frame-b.png', mask: 'edit-mask-b.png' },
]
const track: MarkTrack = { file: 'edit-video-marks/t_00001.mkv [output]', overlay: '/x', shares: [0.1], signature: 's' }

describe('frameAt', () => {
  it('is the 24 fps frame under the playhead, clamped to the rendered length', () => {
    expect(frameAt(0, 124)).toBe(0)
    expect(frameAt(1.0, 124)).toBe(24)
    expect(frameAt(5.2, 124)).toBe(123)
    expect(frameAt(-1, 124)).toBe(0)
  })
})

describe('coverCrop', () => {
  it('keeps the centred band VideoHelperSuite keeps when it scales to cover the render size', () => {
    const c = coverCrop(1080, 1920, 608, 1056)
    const sh = Math.round((1080 * 1056) / 608)
    expect(c.sx).toBe(0)
    expect(c.sw).toBe(1080)
    expect(Math.abs(c.sh - sh)).toBeLessThanOrEqual(1)
    expect(Math.abs(c.sy - (1920 - sh) / 2)).toBeLessThanOrEqual(1)
  })
  it('crops the sides of a source wider than the render', () => {
    const c = coverCrop(2000, 1000, 500, 500)
    expect([c.sx, c.sy, c.sw, c.sh]).toEqual([500, 0, 1000, 1000])
  })
})

describe('lostRuns', () => {
  it('names the runs of frames where nothing is marked', () => {
    expect(lostRuns([0.1, 0, 0, 0.2, 0])).toEqual([{ start: 1, end: 2 }, { start: 4, end: 4 }])
    expect(lostRuns([0.3, 0.2])).toEqual([])
  })
})

describe('keysSignature', () => {
  const size = { w: 608, h: 1056 }
  it('changes with a mask, the follow switch, the clip or the render size, not with the order of the keys', () => {
    const base = keysSignature(keys, true, 'a.mp4', size)
    expect(keysSignature([...keys].reverse(), true, 'a.mp4', size)).toBe(base)
    expect(keysSignature([keys[0], { ...keys[1], mask: 'edit-mask-c.png' }], true, 'a.mp4', size)).not.toBe(base)
    expect(keysSignature(keys, false, 'a.mp4', size)).not.toBe(base)
    expect(keysSignature(keys, true, 'b.mp4', size)).not.toBe(base)
    // Another tier renders, and so follows, at another size (review 2026-11-29, deferred minor).
    expect(keysSignature(keys, true, 'a.mp4', { w: 736, h: 1280 })).not.toBe(base)
  })
})

// Owner's verdict 2026-11-29: Grow 16 / Soft edge 12 showed no seam on any of the 48 measured clips.
describe('the mark defaults', () => {
  it('are Grow 16 and Soft edge 12', () => {
    expect([EDIT_VIDEO_GROW_DEFAULT, EDIT_VIDEO_SOFT_DEFAULT]).toEqual([16, 12])
  })
})

describe('markJobFields', () => {
  it('stamps the mark on a job', () => {
    expect(markJobFields(keys, track, true, 16, 12)).toEqual({
      editWhere: 'area', editTrack: track.file, editKeys: keys, editMarkFollow: true, editGrow: 16, editSoft: 12,
    })
  })
})

describe('overlayUrlFor', () => {
  it('plays the MP4 saved beside the track from disk', () => {
    const url = new URL(overlayUrlFor('edit-video-marks/abc_00001.mkv [output]'), 'http://x')
    expect(url.pathname).toBe('/api/video/file')
    expect(url.searchParams.get('filename')).toBe('abc-overlay_00001.mp4')
    expect(url.searchParams.get('subfolder')).toBe('edit-video-marks')
    expect(url.searchParams.get('type')).toBe('output')
  })
})

describe('withMarkedArea', () => {
  const p = { mode: 'edit', editVideoTask: 'change', editWhere: 'area', editFollow: 'loose', editFirstFrame: 'f.png' } as VideoGenerationParams
  it('renders a marked area Exactly, with no edited first frame', () => {
    expect(withMarkedArea(p)).toMatchObject({ editFollow: 'exact', editFirstFrame: undefined })
  })
  it('leaves a whole-clip edit, or a whole-clip task, as it is', () => {
    expect(withMarkedArea({ ...p, editWhere: 'whole' })).toEqual({ ...p, editWhere: 'whole' })
    expect(withMarkedArea({ ...p, editVideoTask: 'weather' })).toEqual({ ...p, editVideoTask: 'weather' })
  })
})

describe('keyFromExport', () => {
  it('a frame with a mark becomes a key on its still; a frame with nothing marked has none', () => {
    expect(keyFromExport(57, 'edit-frame-b.png', 'edit-mask-c.png')).toEqual({ frame: 57, image: 'edit-frame-b.png', mask: 'edit-mask-c.png' })
    expect(keyFromExport(57, 'edit-frame-b.png', null)).toBeNull()
  })
})

// Review 2026-11-29 #3: each key frame keeps its drawn mark whatever SAM saw, so "lost everywhere" means lost on
// every frame but the keys (else a mark SAM cannot follow renders a one-frame flash).
describe('lostEverywhere', () => {
  it('is lost when only the key frames hold the mark', () => {
    expect(lostEverywhere([0.2, 0, 0, 0], [0])).toBe(true)
    expect(lostEverywhere([0, 0, 0.3, 0], [2])).toBe(true)
    expect(lostEverywhere([0, 0, 0, 0], [])).toBe(true)
  })
  it('is not lost when any other frame holds it, or with no shares yet', () => {
    expect(lostEverywhere([0.2, 0.1, 0, 0], [0])).toBe(false)
    expect(lostEverywhere([], [0])).toBe(false)
  })
})

describe('lostSummary', () => {
  it('says where the mark is lost, in seconds of the clip', () => {
    const shares = [...Array(102).fill(0.1), ...Array(22).fill(0)]
    expect(lostSummary(shares)).toBe('Lost on 22 of 124 frames (4.3–5.2 s)')
    expect(lostSummary([0.1, 0.2])).toBe('Followed on every frame')
    expect(lostSummary([0, 0])).toBe('Lost on every frame')
  })
})

describe('paintFromGrey', () => {
  it('turns a grey mask frame into the mark paint: marked pixels see-through pink, the rest clear', () => {
    const out = paintFromGrey(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]), 140)
    expect([...out]).toEqual([236, 72, 153, 140, 236, 72, 153, 0])
  })
})

describe('restorableVideoMark', () => {
  const job = {
    mode: 'edit', editVideoTask: 'change', editWhere: 'area', editFrom: 'walk.mp4', editTrack: track.file, editKeys: keys,
    editMarkFollow: false, editGrow: 32, editSoft: 20, editSourceWidth: 1080, editSourceHeight: 1920,
  } as VideoGenerationParams
  it('brings a marked job back on the clip it was made from, its follow fresh', () => {
    const back = restorableVideoMark(job, 'walk.mp4')!
    expect(back).toMatchObject({ keys, follow: false, grow: 32, soft: 20 })
    expect(back.track).toMatchObject({ file: track.file, shares: [] })
    // At the size the job rendered: the same tier keeps it fresh.
    expect(back.track!.signature).toBe(keysSignature(keys, false, 'walk.mp4', h3EditSize(job)))
  })
  it('never on another clip, a whole-clip job or a job with no keys', () => {
    expect(restorableVideoMark(job, 'talk.mp4')).toBeNull()
    expect(restorableVideoMark({ ...job, editWhere: 'whole' }, 'walk.mp4')).toBeNull()
    expect(restorableVideoMark({ ...job, editKeys: [] }, 'walk.mp4')).toBeNull()
  })
})
