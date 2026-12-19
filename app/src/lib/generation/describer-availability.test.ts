import { describe, expect, it } from 'vitest'
import { KREA2_TEXT_ENCODER } from '@/lib/video/describe'
import { describerAvailability } from './useDescribePicture'

describe('describerAvailability (Plan 1 review: "no describer is installed" while ComfyUI was still starting)', () => {
  it('an unreadable ComfyUI list is unknown, never "none installed"', () => {
    expect(describerAvailability(null, null)).toEqual({ builtinReady: false, visionModels: [], loaded: false })
  })

  it("reads the built-in describer off ComfyUI's text-encoder list and Ollama's vision models", () => {
    const clip = { CLIPLoader: { input: { required: { clip_name: [[KREA2_TEXT_ENCODER, 'x.safetensors']] } } } }
    expect(describerAvailability(clip, { models: ['qwen3.5:9b'] })).toEqual({ builtinReady: true, visionModels: ['qwen3.5:9b'], loaded: true })
    expect(describerAvailability({ CLIPLoader: { input: { required: { clip_name: [[]] } } } }, null)).toEqual({ builtinReady: false, visionModels: [], loaded: true })
  })
})
