import { describe, it, expect } from 'vitest'
import { kleinWorkflow, kleinEditWorkflow, KLEIN_TE, KLEIN_UPSAMPLER, KLEIN_T2I_SYSTEM, KLEIN_EDIT_SYSTEM } from './flux3-klein'
import type { GenerationParams } from '@/types/workflow'

const base = { ...kleinWorkflow.defaultParams, prompt: 'a cat', seed: 7, upscale: false, detailer: false, promptEnhancer: false } as GenerationParams

describe('FLUX 3 Klein', () => {
  it('builds the distilled recipe', () => {
    const wf = kleinWorkflow.buildPrompt(base)
    expect(wf['f3:clip'].inputs).toMatchObject({ clip_name: KLEIN_TE, type: 'flux3' })
    expect(wf['f3:sampler'].inputs).toMatchObject({ steps: 16, cfg: 1, sampler_name: 'euler', scheduler: 'simple', seed: 7 })
    expect(wf['f3:latent'].class_type).toBe('EmptyFlux2LatentImage')
    expect(wf['f3:pos'].inputs.text).toBe('a cat')
    expect(String(wf['f3:save'].inputs.filename_prefix)).toMatch(/^images\/KLEIN\//)
  })

  it('opens with the upsampler on (BFL: always run one)', () => {
    expect(kleinWorkflow.defaultParams.promptEnhancer).toBe(true)
    // 1 MP + HiRes, not native 2 MP (owner 2026-12-06).
    expect(kleinWorkflow.defaultParams).toMatchObject({ width: 832, height: 1216, upscale: true })
    expect(kleinWorkflow.enhancerFile).toBe(KLEIN_UPSAMPLER)
  })

  // Review Focus 4: the switch is on by default but the upsampler is its own file.
  it('upsamples only with the switch AND the installed file', () => {
    const off = kleinWorkflow.buildPrompt({ ...base, promptEnhancer: true })
    expect(off['f3:pup']).toBeUndefined()
    expect(off['f3:enhance']).toBeUndefined()
    expect(off['f3:pos'].inputs.text).toBe('a cat')
    const wf = kleinWorkflow.buildPrompt({ ...base, promptEnhancer: true, enhancerFile: KLEIN_UPSAMPLER, width: 832, height: 1216 })
    expect(wf['f3:pup'].inputs).toMatchObject({ clip_name: KLEIN_UPSAMPLER, type: 'flux3' })
    expect(wf['f3:enhance'].inputs).toMatchObject({
      clip: ['f3:pup', 0], thinking: false, 'sampling_mode.top_k': 1, 'sampling_mode.presence_penalty': 1.5,
      max_length: 3584, system_prompt: KLEIN_T2I_SYSTEM,
    })
    expect(wf['f3:enhance'].inputs.prompt).toBe('TARGET CANVAS: 2:3\na cat')
    expect(wf['f3:pos'].inputs.text).toEqual(['f3:enhance', 0])
  })

  // Review Focus 3: licence §4a(iv) — owner, 2026-11-14.
  it('never swaps faces, whatever the saved form says', () => {
    expect(kleinWorkflow.supportsInputImage).toBe(false)
    const wf = kleinWorkflow.buildPrompt({ ...base, faceSwap: true, inputImage: 'face.png', detailer: true })
    expect(Object.values(wf).some((n) => /ReActor|Swap/i.test(n.class_type))).toBe(false)
  })

  // Review Focus 2
  it('never reads edit pictures', () => {
    const wf = kleinWorkflow.buildPrompt({ ...base, qwenReferences: ['a.png'] })
    expect(Object.values(wf).some((n) => n.class_type === 'LoadImage')).toBe(false)
  })

  it('takes the negative from the form (inert at cfg 1, real under Expert CFG)', () => {
    expect(kleinWorkflow.buildPrompt({ ...base, negativePrompt: 'blurry' })['f3:neg'].inputs.text).toBe('blurry')
  })
})

describe('FLUX 3 Klein Edit', () => {
  const editBase = { ...kleinEditWorkflow.defaultParams, prompt: 'make it red', seed: 7, upscale: false, detailer: false } as GenerationParams

  it('edits through ReferenceMultiLatent on picture 1’s size', () => {
    const wf = kleinEditWorkflow.buildPrompt({ ...editBase, qwenReferences: ['a.png', 'b.png'], promptEnhancer: false })
    expect(wf['f3:refs'].class_type).toBe('ReferenceMultiLatent')
    expect(wf['f3:refs'].inputs).toMatchObject({
      positive: ['f3:pos', 0], negative: ['f3:neg', 0], vae: ['f3:vae', 0],
      resolution: 'resize', 'resolution.megapixels': 1, 'images.image0': ['f3:pic:0', 0], 'images.image1': ['f3:pic:1', 0],
    })
    expect(wf['f3:sampler'].inputs).toMatchObject({ positive: ['f3:refs', 0], negative: ['f3:refs', 1], latent_image: ['f3:refs', 2] })
    expect(wf['f3:latent']).toBeUndefined()
    expect(wf['f3:pos'].inputs.text).toBe('make it red')
  })

  it('refines with the reference conditioning too', () => {
    const wf = kleinEditWorkflow.buildPrompt({ ...editBase, qwenReferences: ['a.png'], promptEnhancer: false, upscale: true })
    const hires = Object.values(wf).find((n) => n.class_type === 'KSampler' && n !== wf['f3:sampler'])!
    expect(hires.inputs).toMatchObject({ positive: ['f3:refs', 0], negative: ['f3:refs', 1] })
  })

  it('shows the upsampler the pictures, in BFL’s edit scaffold, with no canvas line', () => {
    const wf = kleinEditWorkflow.buildPrompt({ ...editBase, qwenReferences: ['a.png', 'b.png'], promptEnhancer: true, enhancerFile: KLEIN_UPSAMPLER })
    expect(wf['f3:enhance'].inputs).toMatchObject({ system_prompt: KLEIN_EDIT_SYSTEM, 'sampling_mode.presence_penalty': 0, 'images.image1': ['f3:pup:pic:0', 0], 'images.image2': ['f3:pup:pic:1', 0] })
    expect(wf['f3:enhance'].inputs.prompt).toBe('Reference images follow in order (the first image, the second image, ...).\nUser request: make it red\nOutput the caption.')
    // BFL's upsampler budget: 1 MP for one picture, ~0.5 MP each for two, 0.25 MP from three on.
    expect(wf['f3:pup:pic:1'].inputs).toMatchObject({ image: ['f3:pic:1', 0], megapixels: 0.5 })
  })

  // Review Focus 5
  it('sends at most four pictures', () => {
    const wf = kleinEditWorkflow.buildPrompt({ ...editBase, qwenReferences: ['1', '2', '3', '4', '5'] })
    expect(Object.values(wf).filter((n) => n.class_type === 'LoadImage')).toHaveLength(4)
  })

  it('is an Edit Image preset: no chips, no base-image modes, no swap', () => {
    expect(kleinEditWorkflow).toMatchObject({ id: 'klein-edit', referenceSlots: 4, supportsImg2Img: false, supportsInputImage: false, enhancerFile: KLEIN_UPSAMPLER })
    expect(kleinEditWorkflow.editTasks).toBeUndefined()
    const wf = kleinEditWorkflow.buildPrompt({ ...editBase, qwenReferences: ['a.png'], baseImage: 'x.png', editMode: 'img2img' })
    expect(Object.values(wf).filter((n) => n.class_type === 'LoadImage')).toHaveLength(1)
  })
})
