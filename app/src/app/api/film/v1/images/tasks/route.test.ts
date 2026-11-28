import { describe, it, expect, vi, afterEach } from 'vitest'
import { workflows } from '@/lib/workflows'

const hw = vi.hoisted(() => ({ vramGb: 12 as number | null }))
vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy.test' }))
vi.mock('@/lib/settings/settings', () => ({ getSettings: () => ({ comfyuiBaseUrl: 'http://comfy.test' }) }))
vi.mock('@/lib/models/model-families', () => ({ familiesIn: () => ({ 'q.safetensors': 'qwen21', 'z.safetensors': 'zimage' }) }))
vi.mock('@/lib/hardware', () => ({ detectHardware: async () => ({ gpuName: 'GPU', vramGb: hw.vramGb, ramGb: 64, freeDiskGb: 500 }) }))

import { GET } from './route'

const LISTS: Record<string, [string, string[]]> = {
  UNETLoader: ['unet_name', workflows.map((w) => w.baseModel)],
  LoraLoaderModelOnly: ['lora_name', [...workflows.flatMap((w) => (w.requiredLora ? [w.requiredLora] : [])), 'q.safetensors', 'z.safetensors']],
  CLIPLoader: ['clip_name', workflows.flatMap((w) => (w.enhancerFile ? [w.enhancerFile] : []))],
  UpscaleModelLoader: ['model_name', ['4x-UltraSharp.pth']],
}
function comfy() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const node = url.match(/\/object_info\/(\w+)$/)?.[1]
    if (node && LISTS[node]) return Response.json({ [node]: { input: { required: { [LISTS[node][0]]: [LISTS[node][1]] } } } })
    return Response.json({})
  }))
}
afterEach(() => vi.unstubAllGlobals())

type Row = { task: string; references?: boolean; engine?: string; missing?: string[]; models: string[] }

describe('GET /api/film/v1/images/tasks', () => {
  it('tasks: a 12 GB card lists Klein Edit for angle', async () => {
    comfy()
    const res = await GET()
    expect(res.status).toBe(200)
    const { tasks, vramGb } = (await res.json()) as { tasks: Row[]; vramGb: number }
    expect(vramGb).toBe(12)
    expect(tasks.find((t) => t.task === 'angle')).toMatchObject({ engine: 'klein-edit' })
    expect(tasks.find((t) => t.task === 'change')).toMatchObject({ engine: 'moss-edit' })
    expect(tasks.find((t) => t.task === 'new' && t.references)).toMatchObject({ engine: 'klein-edit' })
    expect(tasks.find((t) => t.task === 'new' && !t.references)).toMatchObject({ engine: 'z-image-turbo' })
    // ReActor lists no swap model here: face from card says what it needs.
    expect(tasks.find((t) => t.task === 'face-from-card')).toMatchObject({ missing: ['inswapper_128.onnx'] })
    expect(tasks.find((t) => t.task === 'inpaint')?.models).toContain('krea2-turbo')
  })

  it('tasks: loras per engine', async () => {
    hw.vramGb = 32
    comfy()
    const { loras } = (await (await GET()).json()) as { loras: Record<string, string[]> }
    hw.vramGb = 12
    expect(loras['qwen21']).toContain('q.safetensors')
    expect(loras['qwen21-edit']).toContain('q.safetensors')
    expect(loras['z-image-turbo']).toContain('z.safetensors')
    expect(loras['z-image-turbo']).not.toContain('q.safetensors')
  })

  it('tasks: ComfyUI down is 502', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED') }))
    expect((await GET()).status).toBe(502)
  })
})
