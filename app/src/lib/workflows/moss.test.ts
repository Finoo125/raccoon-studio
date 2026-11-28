import { describe, it, expect } from 'vitest'
import { mossImageWorkflow, mossEditWorkflow, mossTurboWorkflow, MOSS_TE, MOSS_VAE, MOSS_NEGATIVE, MOSS_EDIT_LORA, MOSS_DMD_LORA } from './moss'
import type { GenerationParams } from '@/types/workflow'

const base = { ...mossImageWorkflow.defaultParams, prompt: 'a cat', seed: 7, upscale: false, detailer: false } as GenerationParams

describe('MOSS Image', () => {
  it('builds the OpenMOSS recipe on er_sde', () => {
    const wf = mossImageWorkflow.buildPrompt(base)
    expect(wf['m:clip'].inputs).toMatchObject({ clip_name: MOSS_TE, type: 'moss_image' })
    expect(wf['m:vae'].inputs.vae_name).toBe(MOSS_VAE)
    expect(wf['m:latent'].class_type).toBe('EmptyFlux2LatentImage')
    expect(wf['m:sampler'].inputs).toMatchObject({ steps: 50, cfg: 3, sampler_name: 'er_sde', scheduler: 'simple', model: ['m:slg', 0], seed: 7 })
    expect(wf['m:slg'].inputs).toMatchObject({ double_layers: '', single_layers: '22', start_percent: 0, end_percent: 1 })
    expect(wf['m:neg'].inputs.text).toBe(MOSS_NEGATIVE)
    expect(wf['m:pos'].inputs.text).toBe('a cat')
  })

  it('never adds a ModelSampling node (ModelSamplingSD3 turns MOSS into pure noise)', () => {
    const wf = mossImageWorkflow.buildPrompt({ ...base, upscale: true, detailer: true })
    expect(Object.values(wf).some((n) => n.class_type.startsWith('ModelSampling'))).toBe(false)
  })

  it('runs the enhancer on its own text encoder only when switched on', () => {
    expect(mossImageWorkflow.buildPrompt(base)['m:enhance']).toBeUndefined()
    const wf = mossImageWorkflow.buildPrompt({ ...base, promptEnhancer: true })
    expect(wf['m:enhance'].class_type).toBe('TextGenerateV2')
    // thinking off (decision run D5, 2026-11-14): 0/6 leaks either way, 3–9 s against 33–44 s.
    expect(wf['m:enhance'].inputs).toMatchObject({ clip: ['m:clip', 0], prompt: 'a cat', thinking: false, 'sampling_mode.seed': 7 })
    expect(String(wf['m:enhance'].inputs.system_prompt)).toMatch(/^You are a prompt engineer for an image generation model\./)
    expect(wf['m:pos'].inputs.text).toEqual(['m:enhance', 0])
  })

  it('puts the user LoRAs in the stack, ahead of skip-layer guidance', () => {
    const wf = mossImageWorkflow.buildPrompt({ ...base, loras: [{ name: 'moss-style.safetensors', strength: 0.7 }] })
    expect(wf['m:loras'].inputs).toMatchObject({ lora_01: 'moss-style.safetensors', strength_01: 0.7 })
    expect(wf['m:slg'].inputs.model).toEqual(['m:loras', 0])
  })

  // Review Focus 2: pictures an edit left in the form never reach text-to-image.
  it('never reads edit pictures', () => {
    const wf = mossImageWorkflow.buildPrompt({ ...base, qwenReferences: ['a.png'] })
    expect(Object.values(wf).some((n) => n.class_type === 'LoadImage')).toBe(false)
  })

  it('refines with euler', () => {
    const wf = mossImageWorkflow.buildPrompt({ ...base, upscale: true, detailer: true })
    const refiners = Object.entries(wf).filter(([id, n]) => id !== 'm:sampler' && 'sampler_name' in n.inputs)
    expect(refiners.length).toBeGreaterThan(0)
    expect(refiners.every(([, n]) => n.inputs.sampler_name === 'euler')).toBe(true)
  })

  it('saves under images/MOSS', () => {
    expect(String(mossImageWorkflow.buildPrompt(base)['m:save'].inputs.filename_prefix)).toMatch(/^images\/MOSS\//)
  })
})

describe('MOSS Edit', () => {
  const editBase = { ...mossEditWorkflow.defaultParams, prompt: 'make it red', seed: 7, upscale: false, detailer: false } as GenerationParams

  it('edits on picture 1’s 1 MP canvas with the edit LoRA under the user stack', () => {
    const wf = mossEditWorkflow.buildPrompt({ ...editBase, qwenReferences: ['a.png', 'b.png'] })
    expect(wf['m:pos'].class_type).toBe('TextEncodeMOSSImageEdit')
    expect(wf['m:pos'].inputs).toMatchObject({ prompt: 'make it red', edit_format: 'Moss-Image-Edit', 'images.image_0': ['m:pic:scale', 0], 'images.image_1': ['m:pic:1:fit', 0], vae: ['m:vae', 0] })
    expect(wf['m:neg'].inputs).toMatchObject({ prompt: MOSS_NEGATIVE, 'images.image_0': ['m:pic:scale', 0] })
    expect(wf['m:pic:scale'].inputs).toMatchObject({ image: ['m:pic:0', 0], megapixels: 1, resolution_steps: 16 })
    expect(wf['m:pic:1:fit'].inputs).toMatchObject({ width: ['m:pic:size', 0], height: ['m:pic:size', 1] })
    expect(wf['m:latent'].inputs).toMatchObject({ width: ['m:pic:size', 0], height: ['m:pic:size', 1], batch_size: 1 })
    const edit = Object.entries(wf).find(([, n]) => n.class_type === 'LoraLoaderModelOnly' && n.inputs.lora_name === MOSS_EDIT_LORA)
    expect(edit?.[1].inputs).toMatchObject({ model: ['m:unet', 0], strength_model: 1 })
    expect(wf['m:loras'].inputs.model).toEqual([edit![0], 0])
    expect(wf['m:sampler'].inputs).toMatchObject({ steps: 30, cfg: 4, sampler_name: 'euler', scheduler: 'normal' })
    expect(wf['m:slg'].inputs.end_percent).toBe(1)
  })

  // Review Focus 5
  it('sends at most four pictures and ignores a base image', () => {
    const wf = mossEditWorkflow.buildPrompt({ ...editBase, qwenReferences: ['1', '2', '3', '4', '5'], baseImage: 'x.png', editMode: 'img2img' })
    expect(Object.values(wf).filter((n) => n.class_type === 'LoadImage')).toHaveLength(4)
  })

  it('is an Edit Image preset with no task chips and no enhancer', () => {
    expect(mossEditWorkflow).toMatchObject({ id: 'moss-edit', referenceSlots: 4, supportsImg2Img: false, supportsPromptEnhancer: false })
    expect(mossEditWorkflow.editTasks).toBeUndefined()
    // Without its LoRA the preset reads as not downloaded instead of failing at Generate.
    expect(mossEditWorkflow.requiredLora).toBe(MOSS_EDIT_LORA)
    expect(mossImageWorkflow.requiredLora).toBeUndefined()
    expect(mossEditWorkflow.buildPrompt({ ...editBase, qwenReferences: ['a.png'], promptEnhancer: true })['m:enhance']).toBeUndefined()
  })
})

// Owner, 2026-11-15: lodestones' DMD LoRA (decision run D3: Laplacian p99 0.91 / 0.83x of the
// full recipe, no banding; Kijai's 4-step was 0.82 / 0.83x).
describe('MOSS Turbo', () => {
  const turbo = { ...mossTurboWorkflow.defaultParams, prompt: 'a cat', seed: 7, upscale: true, detailer: true } as GenerationParams

  it('runs the DMD LoRA first in the chain at 8 steps, CFG 1, euler / simple, without skip-layer guidance', () => {
    const wf = mossTurboWorkflow.buildPrompt({ ...turbo, loras: [{ name: 'moss-style.safetensors', strength: 0.7 }] })
    const dmd = Object.entries(wf).find(([, n]) => n.class_type === 'LoraLoaderModelOnly' && n.inputs.lora_name === MOSS_DMD_LORA)
    expect(dmd?.[1].inputs).toMatchObject({ model: ['m:unet', 0], strength_model: 1 })
    expect(wf['m:loras'].inputs).toMatchObject({ model: [dmd![0], 0], lora_01: 'moss-style.safetensors' })
    expect(wf['m:slg']).toBeUndefined()
    expect(wf['m:sampler'].inputs).toMatchObject({ steps: 8, cfg: 1, sampler_name: 'euler', scheduler: 'simple', model: ['m:loras', 0] })
    // Refinement passes sample the same model the main pass does.
    const refiners = Object.entries(wf).filter(([id, n]) => id !== 'm:sampler' && 'sampler_name' in n.inputs)
    expect(refiners.length).toBeGreaterThan(0)
    expect(refiners.every(([, n]) => JSON.stringify(n.inputs.model) === JSON.stringify(['m:loras', 0]) && n.inputs.cfg === 1)).toBe(true)
  })

  it('is a Generate preset that needs the DMD LoRA', () => {
    expect(mossTurboWorkflow).toMatchObject({ id: 'moss-turbo', name: 'MOSS Turbo', requiredLora: MOSS_DMD_LORA, referenceSlots: undefined, supportsImg2Img: true })
    expect(Object.values(mossTurboWorkflow.buildPrompt({ ...turbo, qwenReferences: ['a.png'] })).some((n) => n.class_type === 'LoadImage')).toBe(false)
  })
})
