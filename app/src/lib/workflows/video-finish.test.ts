import { describe, it, expect } from 'vitest'
import type { ComfyUIPrompt } from '@/types/comfyui'
import { buildVideoFinishPrompt } from './video-finish'
import { H3_RIFE_FPS, H3_SAVE_CRF } from './minimax-h3'

const nodes = (g: ComfyUIPrompt) => Object.values(g) as { class_type: string; inputs: Record<string, unknown> }[]
const POST_CLASSES = ['RIFEInterpolation', 'RTXVideoSuperResolution', 'ImageSharpenKJ', 'Film Grain']
const clip = { file: 'film/uploads/x.mp4', location: 'output' as const }

describe('buildVideoFinishPrompt', () => {
  it('all four passes', () => {
    const g = buildVideoFinishPrompt(clip, { rife: true, upscale: true, sharpen: true, filmGrain: true })
    const classes = nodes(g).map((n) => n.class_type)
    expect(nodes(g).find((n) => n.class_type === 'LoadVideo')!.inputs.file).toBe('film/uploads/x.mp4 [output]')
    for (const c of POST_CLASSES) expect(classes).toContain(c)
    expect(nodes(g).find((n) => n.class_type === 'CreateVideo')!.inputs.fps).toBe(H3_RIFE_FPS)
    const save = nodes(g).find((n) => n.class_type === 'SaveVideo')!
    expect(save.inputs['format.codec.encoding.crf']).toBe(H3_SAVE_CRF)
    expect(save.inputs['format.codec']).toBe('h264')
  })

  it('no passes', () => {
    const g = buildVideoFinishPrompt(clip, { rife: false, upscale: false, sharpen: false, filmGrain: false })
    const classes = nodes(g).map((n) => n.class_type)
    for (const c of POST_CLASSES) expect(classes).not.toContain(c)
    const partsId = Object.entries(g).find(([, n]) => (n as { class_type: string }).class_type === 'GetVideoComponents')![0]
    expect(nodes(g).find((n) => n.class_type === 'CreateVideo')!.inputs.fps).toEqual([partsId, 2])
  })
})

describe('the save prefix', () => {
  it('is unchanged by default (Film API), and a given one is used', () => {
    expect(buildVideoFinishPrompt(clip, { upscale: true })['fin:save'].inputs.filename_prefix).toBe('Finish_')
    expect(buildVideoFinishPrompt(clip, { upscale: true }, 'video/EditVideo/x-Upscale_')['fin:save'].inputs.filename_prefix).toBe('video/EditVideo/x-Upscale_')
  })
})
