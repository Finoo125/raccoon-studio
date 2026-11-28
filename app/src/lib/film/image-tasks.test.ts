import { describe, it, expect } from 'vitest'
import { workflows } from '@/lib/workflows'
import { pickEngine, advancedEngines, presetInstalled, fittingLoras, type FilmImageTask, type Installed } from './image-tasks'

const KLEIN_BASE = 'flux3-image-klein-int8-convrot.safetensors'

/** Every file every engine needs, as ComfyUI would list them. */
const ALL: Installed = {
  unet: workflows.map((w) => w.baseModel),
  checkpoint: [],
  lora: workflows.flatMap((w) => (w.requiredLora ? [w.requiredLora] : [])),
  vae: [],
  textEncoder: workflows.flatMap((w) => (w.enhancerFile ? [w.enhancerFile] : [])),
  upscale: ['4x-UltraSharp.pth'],
  swap: ['inswapper_128.onnx'],
}
const without = (file: string): Installed => ({ ...ALL, unet: ALL.unet.filter((f) => f !== file) })
const ctx = (vramGb: number | null, installed = ALL, hasReferences = false) => ({ vramGb, installed, hasReferences })

describe('pickEngine', () => {
  it('a 5090 gets Qwen Edit for an angle', () => {
    expect(pickEngine('angle', ctx(31.8))).toEqual({ engine: 'qwen21-edit' })
  })

  it('a 12 GB card falls back to Klein Edit for an angle and to MOSS Edit for change', () => {
    expect(pickEngine('angle', ctx(12))).toEqual({ engine: 'klein-edit' })
    expect(pickEngine('change', ctx(12))).toEqual({ engine: 'moss-edit' })
  })

  it('MOSS Edit is never picked for angle, framing or new', () => {
    // Even with Klein missing, the answer is "Klein is missing", never MOSS.
    for (const installed of [ALL, without(KLEIN_BASE)]) {
      for (const task of ['angle', 'framing'] as FilmImageTask[]) {
        expect(pickEngine(task, ctx(12, installed))).not.toEqual({ engine: 'moss-edit' })
      }
      expect(pickEngine('new', ctx(12, installed, true))).not.toEqual({ engine: 'moss-edit' })
      expect(pickEngine('new', ctx(12, installed))).not.toEqual({ engine: 'moss-edit' })
    }
  })

  it('unknown VRAM means no fallback', () => {
    expect(pickEngine('angle', ctx(null))).toEqual({ engine: 'qwen21-edit' })
    expect(pickEngine('change', ctx(null))).toEqual({ engine: 'qwen21-edit' })
  })

  it('a 12 GB card without Klein Edit answers what is missing', () => {
    expect(pickEngine('angle', ctx(12, without(KLEIN_BASE)))).toEqual({ missing: [KLEIN_BASE] })
  })

  it('a 7.99 GB card counts as 8 GB', () => {
    expect(pickEngine('sheet', ctx(7.99))).toEqual({ engine: 'klein-edit' })
  })

  it('new pictures: Qwen 2.1 for quality, Z-Image Turbo when fast or under 16 GB, Klein under 12 GB', () => {
    expect(pickEngine('new', ctx(31.8))).toEqual({ engine: 'qwen21' })
    expect(pickEngine('new', { ...ctx(31.8), speed: 'fast' })).toEqual({ engine: 'z-image-turbo' })
    expect(pickEngine('empty-place', ctx(12))).toEqual({ engine: 'z-image-turbo' })
    expect(pickEngine('new', ctx(8))).toEqual({ engine: 'klein' })
    expect(pickEngine('new', ctx(31.8, ALL, true))).toEqual({ engine: 'qwen21-edit' })
    expect(pickEngine('new', ctx(12, ALL, true))).toEqual({ engine: 'klein-edit' })
  })

  it('a big card without Qwen Edit falls to the next engine in the row', () => {
    expect(pickEngine('angle', ctx(31.8, without('Qwen-Image-2.1-viggle-turbo-v0.3-6step-int8_convrot.safetensors'))))
      .toEqual({ engine: 'klein-edit' })
  })

  it('face from card and upscale run their own graphs, and say when their model is missing', () => {
    expect(pickEngine('face-from-card', ctx(8))).toEqual({ engine: 'face-swap' })
    expect(pickEngine('upscale', ctx(8))).toEqual({ engine: 'upscale' })
    expect(pickEngine('face-from-card', ctx(8, { ...ALL, swap: [] }))).toEqual({ missing: ['inswapper_128.onnx'] })
    expect(pickEngine('upscale', ctx(8, { ...ALL, upscale: [] }))).toEqual({ missing: ['4x-UltraSharp.pth'] })
  })

  it('Advanced may pick only presets that can do the task', () => {
    expect(pickEngine('inpaint', ctx(31.8), 'qwen21-edit')).toEqual({ engine: 'z-image-turbo' })
    expect(pickEngine('inpaint', ctx(31.8), 'krea2-turbo')).toEqual({ engine: 'krea2-turbo' })
    expect(pickEngine('angle', ctx(31.8), 'moss-edit')).toEqual({ engine: 'qwen21-edit' })
    expect(pickEngine('change', ctx(12), 'qwen21-edit')).toEqual({ engine: 'qwen21-edit' })
  })

  it('an Advanced pick that is not installed says so, rather than running something else', () => {
    expect(pickEngine('inpaint', ctx(31.8, without('krea2_turbo_fp8_scaled.safetensors')), 'krea2-turbo'))
      .toEqual({ missing: ['krea2_turbo_fp8_scaled.safetensors'] })
  })
})

describe('advancedEngines', () => {
  it('inpaint only on img2img families', () => {
    const img2img = workflows.filter((w) => w.supportsImg2Img).map((w) => w.id)
    expect(advancedEngines('inpaint')).toEqual(img2img)
    expect(advancedEngines('expand')).toEqual(img2img)
  })

  it('pose tasks never offer MOSS Edit; change does', () => {
    expect(advancedEngines('angle')).not.toContain('moss-edit')
    expect(advancedEngines('angle')).toContain('klein-edit')
    expect(advancedEngines('change')).toContain('moss-edit')
  })

  it('text-to-image tasks offer no edit preset', () => {
    expect(advancedEngines('empty-place')).toContain('krea2-turbo')
    expect(advancedEngines('empty-place')).not.toContain('qwen21-edit')
  })
})

describe('presetInstalled', () => {
  it('names the base model, the required LoRA and Klein\'s upsampler when missing', () => {
    const none: Installed = { unet: [], checkpoint: [], lora: [], vae: [], textEncoder: [], upscale: [], swap: [] }
    expect(presetInstalled('moss-edit', none)).toEqual(['moss_image_sft_int8_convrot.safetensors', 'moss_image_edit_lora_rank_64_bf16.safetensors'])
    expect(presetInstalled('klein-edit', none)).toEqual([KLEIN_BASE, 'qwen3.5_9b_flux3_prompt_upsampler_w4a8.safetensors'])
    // Qwen's enhancer is optional: only its model counts.
    expect(presetInstalled('qwen21', none)).toEqual(['qwen_image_2.1_int8_convrot.safetensors'])
    expect(presetInstalled('klein-edit', ALL)).toEqual([])
  })

  it('reads subfolder names the way ComfyUI lists them', () => {
    expect(presetInstalled('sdxl', { ...ALL, unet: [], checkpoint: ['sdxl\\sd_xl_base_1.0.safetensors'] })).toEqual([])
  })
})

describe('fittingLoras', () => {
  // ComfyUI lists subfolders with the OS separator; the family scan keys them with '/'.
  const installed = { unet: [], checkpoint: [], lora: ['a.safetensors', 'sub\\b.safetensors', 'c.safetensors'], vae: [], textEncoder: [], upscale: [], swap: [] }
  const families = { 'a.safetensors': 'qwen21', 'sub/b.safetensors': 'zimage', 'c.safetensors': null } as const

  it('lists the LoRAs of the engine\'s family, plus unrecognised ones', () => {
    expect(fittingLoras('qwen21', installed, families)).toEqual(['a.safetensors', 'c.safetensors'])
    expect(fittingLoras('z-image-turbo', installed, families)).toEqual(['sub\\b.safetensors', 'c.safetensors'])
  })

  it('face swap and upscale take none', () => {
    expect(fittingLoras('face-swap', installed, families)).toEqual([])
    expect(fittingLoras('upscale', installed, families)).toEqual([])
  })
})
