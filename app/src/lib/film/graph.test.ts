import { describe, it, expect } from 'vitest'
import type { ComfyUIPrompt } from '@/types/comfyui'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { minimaxH3Workflow } from '@/lib/workflows/minimax-h3'
import { intoFilmFolder, loaderFiles } from './graph'

const nodes = (g: ComfyUIPrompt) => Object.values(g) as { class_type: string; inputs: Record<string, unknown> }[]

describe('intoFilmFolder', () => {
  it('moves every save into the job folder', () => {
    const g = minimaxH3Workflow.buildPrompt({ ...minimaxH3Workflow.defaultParams, prompt: 'x', seed: 1 } as VideoGenerationParams)
    intoFilmFolder(g, 'j1')
    const saves = nodes(g).filter((n) => 'filename_prefix' in n.inputs)
    expect(saves.length).toBeGreaterThan(0)
    expect(saves.find((n) => n.class_type === 'SaveVideo')!.inputs.filename_prefix).toBe('film/j1/%hour%%minute%%second%-MinimaxH3_')
    for (const n of saves) expect(String(n.inputs.filename_prefix)).toMatch(/^film\/j1\/[^/]+$/)
  })
})

describe('loaderFiles', () => {
  it('lists the loader files', () => {
    const g = {
      '1': { class_type: 'UNETLoader', inputs: { unet_name: 'a.safetensors' } },
      '2': { class_type: 'LoraLoaderModelOnly', inputs: { lora_name: 'b.safetensors' } },
      '3': { class_type: 'LoraLoaderModelOnly', inputs: { lora_name: 'b.safetensors' } },
      '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'None' } },
      '5': { class_type: 'VAELoader', inputs: { vae_name: 'v.safetensors' } },
    } as unknown as ComfyUIPrompt
    expect(loaderFiles(g)).toEqual(['a.safetensors', 'b.safetensors'])
  })
})
