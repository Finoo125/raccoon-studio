import { describe, expect, it } from 'vitest'
import { selectGraph, samCheckpoint } from './edit-select'

describe('selectGraph', () => {
  it('runs SAM 3 on the clicked points and previews the mask', () => {
    const g = selectGraph('a.png', 'sam3.1.safetensors', [{ x: 10.4, y: 20.6, positive: true }, { x: 5, y: 6, positive: false }])
    expect(g['s:ckpt']).toEqual({ class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'sam3.1.safetensors' } })
    expect(g['s:img']).toEqual({ class_type: 'LoadImage', inputs: { image: 'a.png', upload: 'image' } })
    expect(g['s:det'].class_type).toBe('SAM3_Detect')
    expect(g['s:det'].inputs).toMatchObject({
      model: ['s:ckpt', 0], image: ['s:img', 0], threshold: 0.5, refine_iterations: 2, individual_masks: false,
      positive_coords: '[{"x":10,"y":21}]', negative_coords: '[{"x":5,"y":6}]',
    })
    expect(g['s:mimg']).toEqual({ class_type: 'MaskToImage', inputs: { mask: ['s:det', 0] } })
    expect(g['s:out']).toEqual({ class_type: 'PreviewImage', inputs: { images: ['s:mimg', 0] } })
  })
  it('sends an empty side as "[]"', () => {
    expect(selectGraph('a.png', 's', [{ x: 1, y: 1, positive: true }])['s:det'].inputs.negative_coords).toBe('[]')
  })
  it('picks a SAM 3 checkpoint from ComfyUI\'s list', () => {
    expect(samCheckpoint(['sdxl.safetensors', 'sam3.1_multiplex_fp16.safetensors'])).toBe('sam3.1_multiplex_fp16.safetensors')
    expect(samCheckpoint(['sdxl.safetensors', 'sam_vit_b.pth'])).toBeNull()
  })
})
