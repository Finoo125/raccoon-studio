import { describe, it, expect, vi, afterEach } from 'vitest'

vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy.test' }))
vi.mock('@/lib/settings/settings', () => ({ getSettings: () => ({ comfyuiBaseUrl: 'http://comfy.test' }) }))
const HARDWARE = { gpuName: 'RTX 5090', vramGb: 31.8, ramGb: 64, freeDiskGb: 500 }
vi.mock('@/lib/hardware', () => ({ detectHardware: async () => HARDWARE }))
// Every add-on but the Prompt Helper: `promptHelper` must read its own entitlement.
vi.mock('@/lib/addons/entitlement', () => ({ isFeatureUnlocked: async (id: string) => id !== 'prompt-builder' }))

import { GET } from './route'

afterEach(() => vi.unstubAllGlobals())

const combo = (node: string, field: string, files: string[]) => ({ [node]: { input: { required: { [field]: [files] } } } })

describe('GET /api/film/v1/info', () => {
  it('info: up', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/queue')) return Response.json({ queue_running: [[0, 'a']], queue_pending: [[1, 'b'], [2, 'c']] })
      if (url.endsWith('/object_info/UNETLoader')) return Response.json(combo('UNETLoader', 'unet_name', ['u.safetensors']))
      if (url.endsWith('/object_info/CheckpointLoaderSimple')) return Response.json(combo('CheckpointLoaderSimple', 'ckpt_name', ['c.safetensors']))
      if (url.endsWith('/object_info/LoraLoaderModelOnly')) return Response.json(combo('LoraLoaderModelOnly', 'lora_name', ['l.safetensors']))
      if (url.endsWith('/object_info/UpscaleModelLoader')) return Response.json(combo('UpscaleModelLoader', 'model_name', ['4x-UltraSharp.pth']))
      // A node ComfyUI does not have (ReActor not loaded) answers {}: it lists nothing.
      if (url.includes('/object_info/')) return Response.json({})
      return new Response('no', { status: 404 })
    }))
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      api: 1, embed: 5, ends: true, batch: true, trims: true, voices: true, edits: true, h3Prompts: true, refModOff: true, middles: true, pov: true, faceSwaps: true, promptHelper: false, videoEditing: true, comfyui: 'up', queue: { running: 1, pending: 2 }, hardware: HARDWARE,
      models: {
        unet: ['u.safetensors'], checkpoint: ['c.safetensors'], lora: ['l.safetensors'],
        vae: [], textEncoder: [], upscale: ['4x-UltraSharp.pth'], swap: [],
      },
    })
  })

  it('every ComfyUI read carries a timeout (a hung ComfyUI must read as down, not hang)', async () => {
    const f = vi.fn(async () => Response.json({}))
    vi.stubGlobal('fetch', f)
    await GET()
    expect(f.mock.calls.length).toBe(8)
    for (const [, init] of f.mock.calls as unknown as [string, RequestInit][]) expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('info: down', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED') }))
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      api: 1, embed: 5, ends: true, batch: true, trims: true, voices: true, edits: true, h3Prompts: true, refModOff: true, middles: true, pov: true, faceSwaps: true, promptHelper: false, videoEditing: true, comfyui: 'down', queue: { running: 0, pending: 0 }, hardware: HARDWARE,
      models: { unet: [], checkpoint: [], lora: [], vae: [], textEncoder: [], upscale: [], swap: [] },
    })
  })
})
