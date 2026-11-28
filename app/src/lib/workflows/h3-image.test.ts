import { describe, it, expect } from 'vitest'
import { h3ImageWorkflow, h3ImageEditWorkflow, H3_IMAGE_TE, H3_IMAGE_VAE, H3_IMAGE_PE, H3_RATIOS_8MP, H3_RATIOS_16MP } from './h3-image'
import prompts from './h3-image-prompts.json'
import { pageOf } from './preset-families'
import { loraPoolFor } from '@/lib/models/lora-family'
import type { GenerationParams } from '@/types/workflow'

const base = { ...h3ImageWorkflow.defaultParams, prompt: 'a cat', seed: 7, detailer: false } as GenerationParams

describe('MiniMax H3 Image', () => {
  it('builds the template recipe with no shift node', () => {
    const wf = h3ImageWorkflow.buildPrompt(base)
    expect(wf['h:clip'].inputs).toMatchObject({ clip_name: H3_IMAGE_TE, type: 'minimax' })
    expect(wf['h:vae'].inputs.vae_name).toBe(H3_IMAGE_VAE)
    expect(wf['h:cond'].inputs).toMatchObject({ prompt: 'a cat', width: 2368, height: 3552, vae: ['h:vae', 0] })
    // 8 MP for every card (owner, 2026-11-15): 15.8 s on the 5090 against 16 MP's 25.9 s.
    expect(h3ImageWorkflow.aspectRatios).toBe(H3_RATIOS_8MP)
    expect(wf['h:sampler'].inputs).toMatchObject({ steps: 6, cfg: 1, sampler_name: 'euler', scheduler: 'simple', seed: 7, latent_image: ['h:cond', 1] })
    expect(wf['h:neg'].class_type).toBe('ConditioningZeroOut')
    expect(Object.values(wf).some((n) => /ModelSampling|SigmaShift/.test(n.class_type))).toBe(false)
  })

  // Review Focus 2: a bad JSON answer extracts to "" — render the typed prompt instead of nothing.
  it('runs the expander only with its file, and falls back to the typed prompt on an empty answer', () => {
    expect(h3ImageWorkflow.buildPrompt({ ...base, promptEnhancer: true })['h:pe']).toBeUndefined()
    const wf = h3ImageWorkflow.buildPrompt({ ...base, promptEnhancer: true, enhancerFile: H3_IMAGE_PE })
    expect(wf['h:pe'].inputs).toMatchObject({ thinking: true, 'sampling_mode.seed': 7, max_length: 8192 })
    expect(String(wf['h:pe'].inputs.prompt)).toContain('a cat')
    expect(String(wf['h:pe'].inputs.prompt)).not.toContain('{input text}')
    expect(wf['h:pe:json'].inputs.key).toBe('expanded_caption')
    expect(wf['h:pe:empty'].inputs).toMatchObject({ string_a: ['h:pe:json', 0], string_b: '', mode: 'Equal' })
    expect(wf['h:pe:pick'].inputs).toMatchObject({ switch: ['h:pe:empty', 0], on_true: 'a cat', on_false: ['h:pe:json', 0] })
    expect(wf['h:cond'].inputs.prompt).toEqual(['h:pe:pick', 0])
  })

  it('puts a typed dollar pattern into the expander as typed', () => {
    const wf = h3ImageWorkflow.buildPrompt({ ...base, prompt: 'a sign: 5$& off', promptEnhancer: true, enhancerFile: H3_IMAGE_PE })
    expect(String(wf['h:pe'].inputs.prompt)).toContain('a sign: 5$& off')
  })

  // Review Focus 1
  it('never reads edit pictures', () => {
    const wf = h3ImageWorkflow.buildPrompt({ ...base, qwenReferences: ['a.png'] })
    expect(Object.values(wf).some((n) => n.class_type === 'LoadImage')).toBe(false)
  })

  it('repeats the latent for a batch', () => {
    expect(h3ImageWorkflow.buildPrompt({ ...base, batchSize: 2 })['h:batch'].inputs).toMatchObject({ samples: ['h:cond', 1], amount: 2 })
  })

  it('renders the same shape from the 16 MP ladder when the 16 MP switch is on', () => {
    H3_RATIOS_8MP.forEach((r, i) => {
      const wf = h3ImageWorkflow.buildPrompt({ ...base, width: r.width, height: r.height, upscale: true })
      expect(wf['h:cond'].inputs).toMatchObject({ width: H3_RATIOS_16MP[i].width, height: H3_RATIOS_16MP[i].height })
    })
    // An older job saved at 16 MP renders as saved, switch or not.
    expect(h3ImageWorkflow.buildPrompt({ ...base, width: 3360, height: 5024, upscale: true })['h:cond'].inputs).toMatchObject({ width: 3360, height: 5024 })
    expect(h3ImageWorkflow).toMatchObject({ supportsUpscale: true, upscaleTile: { label: '16 MP' } })
    expect(h3ImageWorkflow.defaultParams.upscale).toBe(false)
  })

  it('saves under images/H3IMAGE', () => {
    expect(String(h3ImageWorkflow.buildPrompt(base)['h:save'].inputs.filename_prefix)).toMatch(/^images\/H3IMAGE\//)
  })

  // Its own family keeps H3 video DiTs out of the Model list; its slots list the H3 LoRAs.
  it('chains the picked LoRAs model-only into the sampler and the detailer', () => {
    expect(h3ImageWorkflow).toMatchObject({ supportsLoRA: true, loraFamily: 'h3image' })
    expect(loraPoolFor(h3ImageWorkflow.loraFamily)).toBe('h3')
    const wf = h3ImageWorkflow.buildPrompt({ ...base, detailer: true, loras: [{ name: 'a.safetensors', strength: 0.8 }, { name: '' }, { name: 'b.safetensors' }] })
    expect(wf['h:lora:0']).toEqual({ class_type: 'LoraLoaderModelOnly', inputs: { lora_name: 'a.safetensors', strength_model: 0.8, model: ['h:unet', 0] } })
    expect(wf['h:lora:1'].inputs).toMatchObject({ lora_name: 'b.safetensors', model: ['h:lora:0', 0] })
    expect(wf['h:sampler'].inputs.model).toEqual(['h:lora:1', 0])
    expect(Object.values(wf).filter((n) => JSON.stringify(n.inputs.model) === JSON.stringify(['h:lora:1', 0]))).toHaveLength(2)
    expect(h3ImageWorkflow.buildPrompt(base)['h:sampler'].inputs.model).toEqual(['h:unet', 0])
  })
})

describe('MiniMax H3 Image Edit', () => {
  const editBase = { ...h3ImageEditWorkflow.defaultParams, prompt: 'make it red', seed: 7, detailer: false } as GenerationParams

  it('edits on picture 1 scaled to 4 MP on a 32 px grid; references go in as loaded', () => {
    const wf = h3ImageEditWorkflow.buildPrompt({ ...editBase, qwenReferences: ['a.png', 'b.png'], promptEnhancer: false })
    expect(wf['h:pic:0'].inputs.image).toBe('a.png')
    expect(wf['h:pic:4mp'].inputs).toMatchObject({ input: ['h:pic:0', 0], resize_type: 'scale total pixels', 'resize_type.megapixels': 4, scale_method: 'area' })
    expect(wf['h:pic:32'].inputs).toMatchObject({ input: ['h:pic:4mp', 0], resize_type: 'scale to multiple', 'resize_type.multiple': 32 })
    expect(wf['h:pic:size'].inputs.image).toEqual(['h:pic:32', 0])
    expect(wf['h:cond'].inputs).toMatchObject({
      prompt: 'make it red', width: ['h:pic:size', 0], height: ['h:pic:size', 1],
      'images.image_1': ['h:pic:32', 0], 'images.image_2': ['h:pic:1', 0],
    })
    expect(wf['h:pic:1'].inputs.image).toBe('b.png')
  })

  // Review Focus 3
  it('sends at most four pictures and ignores a base image, a batch size and the 16 MP switch', () => {
    expect(h3ImageEditWorkflow.supportsUpscale).toBe(false)
    const wf = h3ImageEditWorkflow.buildPrompt({ ...editBase, qwenReferences: ['1', '2', '3', '4', '5'], baseImage: 'x.png', batchSize: 3, upscale: true })
    expect(Object.values(wf).filter((n) => n.class_type === 'LoadImage')).toHaveLength(4)
    expect(wf['h:batch']).toBeUndefined()
  })

  it('shows the expander every picture and gives it the edit prompts', () => {
    const wf = h3ImageEditWorkflow.buildPrompt({ ...editBase, qwenReferences: ['a.png', 'b.png'], promptEnhancer: true, enhancerFile: H3_IMAGE_PE })
    expect(wf['h:pe'].inputs).toMatchObject({ 'images.image1': ['h:pic:32', 0], 'images.image2': ['h:pic:1', 0], system_prompt: prompts.system })
    expect(String(wf['h:pe'].inputs.prompt)).toBe(prompts.edit_user.replace('{input text}', 'make it red'))
    expect(wf['h:cond'].inputs.prompt).toEqual(['h:pe:pick', 0])
  })

  it('is an Edit Image preset with four slots, no task chips and the expander on', () => {
    expect(h3ImageEditWorkflow).toMatchObject({ id: 'h3-image-edit', name: 'MiniMax H3 Image Edit', referenceSlots: 4 })
    expect(h3ImageEditWorkflow.defaultParams.promptEnhancer).toBe(true)
    expect(h3ImageEditWorkflow.editTasks).toBeUndefined()
    expect(pageOf('h3-image-edit')).toBe('edit')
  })
})

describe('MiniMax H3 Image detailer', () => {
  // Decision run D4 (2026-11-15): the detailer's [CONCAT] skin-texture tokens outgrow the
  // conditioning's minimax_token_tags and the model raises IndexError in _tag_runs.
  it('runs the face detailer without the [CONCAT] wildcard', () => {
    const wf = h3ImageWorkflow.buildPrompt({ ...base, detailer: true })
    expect(wf['det:face'].inputs.wildcard).toBe('')
  })

  // 2026-11-15 A/B: the detailer made H3 faces blotchy on every seed, so it is off unless asked for.
  it('is off by default and when unset, but a face swap still forces it on', () => {
    for (const w of [h3ImageWorkflow, h3ImageEditWorkflow]) expect(w.defaultParams.detailer).toBe(false)
    expect(h3ImageWorkflow.buildPrompt({ ...base, detailer: undefined })['det:face']).toBeUndefined()
    const swap = h3ImageWorkflow.buildPrompt({ ...base, faceSwap: true, inputImage: 'face.png' })
    expect(swap['det:face']).toBeDefined()
  })
})
