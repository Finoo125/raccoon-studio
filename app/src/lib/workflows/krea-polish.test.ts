import { describe, it, expect } from 'vitest'
import { appendKreaPolish, KREA_POLISH, KREA_POLISH_FILES } from './krea-polish'
import { loaderFiles } from '@/lib/film/graph'
import type { ComfyUIPrompt } from '@/types/comfyui'
import { krea2TurboWorkflow } from './krea2'

const qwen = (): ComfyUIPrompt => ({
  'q:decode': { class_type: 'VAEDecode', inputs: {} },
  'q:save': { class_type: 'SaveImage', inputs: { images: ['q:decode', 0], filename_prefix: 'x' } },
})
const polished = () => { const wf = qwen(); appendKreaPolish(wf, 'a photo', 42); return wf }
const ofClass = (wf: ComfyUIPrompt, c: string) => Object.entries(wf).filter(([id, n]) => id.startsWith('polish:') && n.class_type === c)
const node = (wf: ComfyUIPrompt, ref: unknown) => wf[(ref as [string, number])[0]]

describe('appendKreaPolish', () => {
  it('samples twice with euler at denoise 0.1, the job seed, Krea Turbo budget', () => {
    const samplers = ofClass(polished(), 'KSampler')
    expect(samplers).toHaveLength(2)
    for (const [, s] of samplers) {
      expect(s.inputs).toMatchObject({ sampler_name: 'euler', scheduler: 'simple', steps: 8, cfg: 1, denoise: 0.1, seed: 42 })
    }
  })

  it('encodes the Qwen picture for pass 1', () => {
    const wf = polished()
    const [first] = ofClass(wf, 'KSampler').map(([, s]) => s).filter((s) => node(wf, node(wf, s.inputs.latent_image).inputs.pixels) === wf['q:decode'])
    expect(first).toBeDefined()
  })

  it('encodes the UltraSharp picture, 1.477x, for pass 2', () => {
    const wf = polished()
    const [[, scale]] = ofClass(wf, 'ImageScaleBy')
    expect(scale.inputs.scale_by).toBeCloseTo(0.36925, 5)
    const up = node(wf, scale.inputs.image)
    expect(up.class_type).toBe('ImageUpscaleWithModel')
    expect(node(wf, up.inputs.upscale_model).inputs.model_name).toBe('4x-UltraSharp.pth')
    // UltraSharp reads pass 1's picture.
    const pass1 = node(wf, node(wf, up.inputs.image).inputs.samples)
    expect(node(wf, pass1.inputs.latent_image).inputs.pixels).toEqual(['q:decode', 0])
    const pass2 = ofClass(wf, 'KSampler').map(([, s]) => s).find((s) => s !== pass1)!
    expect(node(wf, pass2.inputs.latent_image).inputs.pixels).toEqual([ofClass(wf, 'ImageScaleBy')[0][0], 0])
  })

  it('gives the save node the polished picture through a film grain', () => {
    const wf = polished()
    const grain = node(wf, wf['q:save'].inputs.images)
    expect(grain.class_type).toBe('Film Grain')
    expect(grain.inputs.intensity).toBe(0.04)
    const decode = node(wf, grain.inputs.image)
    expect(decode.class_type).toBe('VAEDecode')
    expect(node(wf, node(wf, node(wf, decode.inputs.samples).inputs.latent_image).inputs.pixels).class_type).toBe('ImageScaleBy')
  })

  it('loads Krea once and names every file the job needs', () => {
    const wf = polished()
    expect(ofClass(wf, 'UNETLoader').map(([, n]) => n.inputs.unet_name)).toEqual(['krea2_turbo_fp8_scaled.safetensors'])
    expect(ofClass(wf, 'CLIPLoader').map(([, n]) => n.inputs)).toEqual([expect.objectContaining({ clip_name: 'qwen3vl_4b_fp8_scaled.safetensors', type: 'krea2' })])
    expect(ofClass(wf, 'VAELoader')).toHaveLength(1)
    // The recipe's models (loaderFiles names unets, checkpoints and LoRAs only).
    expect(loaderFiles(wf)).toContain('krea2_turbo_fp8_scaled.safetensors')
    // What the install check reads: every file the nodes load, by ComfyUI's list.
    expect(KREA_POLISH_FILES).toEqual({ unet: ['krea2_turbo_fp8_scaled.safetensors'], textEncoder: ['qwen3vl_4b_fp8_scaled.safetensors'], vae: ['qwen_image_vae.safetensors'], upscale: ['4x-UltraSharp.pth'] })
    expect(ofClass(wf, 'UpscaleModelLoader').map(([, n]) => n.inputs.model_name)).toEqual(KREA_POLISH_FILES.upscale)
  })

  it('takes the words as the prompt, with no enhancer', () => {
    const wf = polished()
    expect(ofClass(wf, 'CLIPTextEncode').map(([, n]) => n.inputs.text)).toEqual(['a photo'])
    expect(Object.values(wf).some((n) => n.class_type === 'TextGenerate')).toBe(false)
  })

  it('names the files Krea itself loads (review M7)', () => {
    const krea = krea2TurboWorkflow.buildPrompt({ prompt: 'x', width: 1024, height: 1024, seed: 1 })
    const file = (c: string, k: string) => Object.values(krea).find((n) => n.class_type === c)!.inputs[k]
    expect(KREA_POLISH_FILES).toMatchObject({ unet: [file('UNETLoader', 'unet_name')], textEncoder: [file('CLIPLoader', 'clip_name')], vae: [file('VAELoader', 'vae_name')] })
  })

  it('polishes the picture before its own film grain, and grains once at the end (review M6)', () => {
    const wf: ComfyUIPrompt = {
      'q:decode': { class_type: 'VAEDecode', inputs: {} },
      'grain:film': { class_type: 'Film Grain', inputs: { image: ['q:decode', 0] } },
      'q:save': { class_type: 'SaveImage', inputs: { images: ['grain:film', 0], filename_prefix: 'x' } },
    }
    appendKreaPolish(wf, 'a photo', 1)
    expect(wf['polish:encode1'].inputs.pixels).toEqual(['q:decode', 0])
    expect(wf['q:save'].inputs.images).toEqual(['polish:grain', 0])
  })

  it('throws on a graph with no picture to save', () => {
    expect(() => appendKreaPolish({ a: { class_type: 'VAEDecode', inputs: {} } }, 'a photo', 1)).toThrow('No picture to polish')
  })

  it('names what it ran for the recipe', () => {
    expect(KREA_POLISH).toEqual({ engine: 'krea2-turbo', denoise: [0.1, 0.1], upscale: '4x-UltraSharp.pth', scale: 1.477 })
  })
})
