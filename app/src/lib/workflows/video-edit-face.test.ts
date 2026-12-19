import { describe, expect, test } from 'vitest'
import { faceGraph } from './video-edit-face'

describe('faceGraph', () => {
  test('the graph tracks one face on every frame and saves the masks as a grey clip', () => {
    const g = faceGraph('C:/o/a.mp4', 'sam3.1_multiplex_fp16.safetensors', 'video-editing-faces/x', { w: 640, h: 436 })
    const by = (cls: string) => Object.values(g).find((n) => n.class_type === cls)!
    expect(by('CheckpointLoaderSimple').inputs.ckpt_name).toBe('sam3.1_multiplex_fp16.safetensors')
    expect(by('CLIPTextEncode').inputs.text).toBe('face')
    expect(by('VHS_LoadVideoPath').inputs).toMatchObject({ video: 'C:/o/a.mp4', force_rate: 0, custom_width: 640, custom_height: 436 })
    expect(by('SAM3_VideoTrack').inputs).toMatchObject({ detection_threshold: 0.5, max_objects: 1, detect_interval: 1 })
    expect(by('VHS_VideoCombine').inputs).toMatchObject({ format: 'video/ffv1-mkv', pix_fmt: 'gray', filename_prefix: 'video-editing-faces/x' })
  })

  test('a part of a long file is read from where it starts, at fewer frames a second (B-55)', () => {
    const g = faceGraph('C:/o/a.mp4', 'sam.safetensors', 'x', { w: 640, h: 360 }, { rate: 12, skip: 60, count: 240 })
    expect(g['face:load'].inputs).toMatchObject({ force_rate: 12, skip_first_frames: 60, frame_load_cap: 240 })
  })
})
