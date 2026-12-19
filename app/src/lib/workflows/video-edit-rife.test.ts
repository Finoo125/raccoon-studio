import { describe, expect, test } from 'vitest'
import { rifeGraph } from './video-edit-rife'

describe('rifeGraph', () => {
  test('interpolates a file to the dense rate and saves it at that rate, no sound', () => {
    const g = rifeGraph('C:/p/.cache/derived/s.mp4', 45, 96, 'video-editing-derived/abc')
    const by = (cls: string) => Object.values(g).find((n) => n.class_type === cls)!
    expect(by('VHS_LoadVideoPath').inputs).toMatchObject({ video: 'C:/p/.cache/derived/s.mp4', force_rate: 0 })
    expect(by('RIFEInterpolation').inputs).toMatchObject({ source_fps: 45, target_fps: 96, scale: 1 })
    expect(by('CreateVideo').inputs).toMatchObject({ fps: 96 })
    expect(by('CreateVideo').inputs.audio).toBeUndefined()
    expect(by('SaveVideo').inputs).toMatchObject({ filename_prefix: 'video-editing-derived/abc', format: 'mp4' })
  })
})

describe('rifeGraph window (final review #10)', () => {
  test('reads only its window of the file', () => {
    const g = rifeGraph('C:/o/a.mp4', 24, 48, 'p', { inSec: 1, outSec: 4 })
    const load = Object.values(g).find((n) => n.class_type === 'VHS_LoadVideoPath')!
    expect(load.inputs).toMatchObject({ skip_first_frames: 24, frame_load_cap: 72 })
  })
})
