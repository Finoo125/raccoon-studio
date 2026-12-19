import { describe, it, expect } from 'vitest'
import { followGraph } from './edit-follow'
import type { MarkKey } from '@/lib/video/edit-marks'

const keys: MarkKey[] = [
  { frame: 0, image: 'edit-frame-a.png', mask: 'edit-mask-a.png' },
  { frame: 57, image: 'edit-frame-b.png', mask: 'edit-mask-b.png' },
]
const base = { clip: 'walk.mp4', width: 608, height: 1056, frames: 124, keys, name: 'abc' }
const nodes = (wf: ReturnType<typeof followGraph>, cls: string) => Object.values(wf).filter((n) => n.class_type === cls)

describe('followGraph', () => {
  it('follows every key through the clip at the render size and saves a lossless and a playable copy', () => {
    const wf = followGraph({ ...base, follow: true, ckpt: 'sam3.1_multiplex_fp16.safetensors' })
    const [load] = nodes(wf, 'VHS_LoadVideo')
    expect(load.inputs).toMatchObject({ video: 'walk.mp4', force_rate: 24, custom_width: 608, custom_height: 1056, frame_load_cap: 124, skip_first_frames: 0 })
    const [follow] = nodes(wf, 'RaccoonFollowMark')
    expect(follow.inputs).toMatchObject({ key_frames: '0,57', follow: true })
    expect(nodes(wf, 'LoadImage').map((n) => n.inputs.image)).toEqual(['edit-mask-a.png', 'edit-mask-b.png'])
    expect(nodes(wf, 'CheckpointLoaderSimple').map((n) => n.inputs.ckpt_name)).toEqual(['sam3.1_multiplex_fp16.safetensors'])
    const saves = nodes(wf, 'VHS_VideoCombine')
    expect(saves.map((n) => [n.inputs.format, n.inputs.filename_prefix, n.inputs.save_output])).toEqual([
      ['video/ffv1-mkv', 'edit-video-marks/abc', true],
      ['video/h264-mp4', 'edit-video-marks/abc-overlay', true],
    ])
    expect(saves[0].inputs.pix_fmt).toBe('gray')
  })

  it('needs no SAM model with Follow it off', () => {
    const wf = followGraph({ ...base, keys: [keys[0]], follow: false, ckpt: null })
    expect(nodes(wf, 'CheckpointLoaderSimple')).toHaveLength(0)
    expect(nodes(wf, 'RaccoonFollowMark')[0].inputs).toMatchObject({ key_frames: '0', follow: false })
    expect(nodes(wf, 'RaccoonFollowMark')[0].inputs.model).toBeUndefined()
  })
})
