import { describe, it, expect } from 'vitest'
import { loraIsMissing, modelsForFamily } from './lora-family'

describe('loraIsMissing', () => {
  it('flags a selection ComfyUI no longer lists', () => {
    expect(loraIsMissing('gone.safetensors', ['here.safetensors'], true)).toBe(true)
  })

  it('keeps a selection that is still installed', () => {
    expect(loraIsMissing('here.safetensors', ['here.safetensors'], true)).toBe(false)
  })

  it('reports nothing missing until the list has loaded', () => {
    // Not-yet-loaded means ComfyUI is unreachable or still answering, not that
    // every LoRA was uninstalled — clearing here would wipe the form every time
    // the backend hiccups.
    expect(loraIsMissing('here.safetensors', [], false)).toBe(false)
    expect(loraIsMissing('', ['here.safetensors'], true)).toBe(false)
  })

  it('flags a selection once the list has loaded genuinely empty', () => {
    // An install with zero LoRAs reports []. Inferring "not loaded" from that
    // stranded a name remembered from a previous install, and it broke every job.
    expect(loraIsMissing('gone.safetensors', [], true)).toBe(true)
  })
})

// Final review, part 4: a preset with no family (then MiniMax H3 Image) listed every
// installed diffusion model, so a model picked under another family followed the user in.
describe('modelsForFamily', () => {
  const names = ['z_image_turbo.safetensors', '10Eros_Max.safetensors', 'mystery.safetensors']
  const families = { 'z_image_turbo.safetensors': 'zimage', '10Eros_Max.safetensors': 'h3', 'mystery.safetensors': null } as const
  it('offers nothing to a preset with no family', () => {
    expect(modelsForFamily(names, families, undefined)).toEqual([])
  })
  it('filters by family otherwise, unrecognised files included', () => {
    expect(modelsForFamily(names, families, 'zimage')).toEqual(['z_image_turbo.safetensors', 'mystery.safetensors'])
  })
})
