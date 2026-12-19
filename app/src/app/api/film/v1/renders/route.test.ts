import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'

vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy.test' }))
vi.mock('@/lib/film/progress', async (orig) => ({ ...(await orig<typeof import('@/lib/film/progress')>()), ensureFilmSocket: vi.fn() }))
const probe = vi.fn()
vi.mock('@/lib/video/probe-source', () => ({ probeEditSource: (url: string) => probe(url) }))

import { POST } from './route'
import { H3_PRISM } from '@/lib/workflows/minimax-h3'

let dataDir: string
let prompts: { prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }> }[]
let vram = 32
function comfy(answer: () => Response = () => Response.json({ prompt_id: 'p', node_errors: {} }), unets: string[] = []) {
  prompts = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/prompt')) { prompts.push(JSON.parse(String(init!.body))); return answer() }
    if (url.endsWith('/object_info/UNETLoader')) return Response.json({ UNETLoader: { input: { required: { unet_name: [unets] } } } })
    if (url.endsWith('/system_stats')) return Response.json({ devices: [{ name: `cuda:0 NVIDIA GeForce RTX ${vram > 24 ? 5090 : 4080} : x`, vram_total: vram * 1024 ** 3 }] })
    return new Response('{}')
  }))
}
const render = (body: unknown) =>
  POST(new NextRequest('http://localhost:3000/api/film/v1/renders', { method: 'POST', body: JSON.stringify(body) }))

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-renders-'))
  process.env.RACCOON_DATA_DIR = dataDir
  probe.mockReset()
  delete (globalThis as { __raccoonSubmitState?: unknown }).__raccoonSubmitState
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.RACCOON_DATA_DIR
  fs.rmSync(dataDir, { recursive: true, force: true })
})

const T2V = { mode: 't2v', prompt: 'A red kite rises.', seed: 7, durationSeconds: 5 }

describe('POST /api/film/v1/renders', () => {
  it('renders PRISM from the file the form would pick: the one listed, else by the card (32 GB: int8, 16 GB: W6A8)', async () => {
    const unet = async (listed: string[]) => {
      comfy(undefined, listed)
      expect((await render({ ...T2V, h3Checkpoint: 'prism' })).status).toBe(201)
      return Object.values(prompts[0].prompt).find((n) => n.class_type === 'UNETLoader')?.inputs.unet_name
    }
    expect(await unet([H3_PRISM.compactCkpt])).toBe(H3_PRISM.compactCkpt)
    expect(await unet([H3_PRISM.ckpt, H3_PRISM.compactCkpt])).toBe(H3_PRISM.ckpt)
    expect(await unet([])).toBe(H3_PRISM.ckpt)
    vram = 16
    expect(await unet([H3_PRISM.ckpt, H3_PRISM.compactCkpt])).toBe(H3_PRISM.compactCkpt)
    vram = 32
  })

  it('renders: t2v submits', async () => {
    comfy()
    const res = await render(T2V)
    expect(res.status).toBe(201)
    const { job } = await res.json()
    expect(job.status).toBe('queued')
    expect(job.recipe).toMatchObject({ api: 1, kind: 'render', request: T2V, seed: 7 })
    expect(Array.isArray(job.recipe.models)).toBe(true)
    expect(job.recipe.models.length).toBeGreaterThan(0)
    const classes = Object.values(prompts[0].prompt).map((n) => n.class_type)
    for (const c of ['RIFEInterpolation', 'RTXVideoSuperResolution', 'ImageSharpenKJ', 'Film Grain']) expect(classes).not.toContain(c)
  })

  it('renders: invalid', async () => {
    comfy()
    const res = await render({ ...T2V, lora1: 'x' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/Unknown field: lora1/)
    expect(prompts).toHaveLength(0)
  })

  it('renders: edit probes first', async () => {
    comfy()
    probe.mockResolvedValue({ width: 720, height: 1280, frames: 240, hasAudio: true, durationSec: 10 })
    const res = await render({ mode: 'edit', prompt: 'make it rain', seed: 1, editSource: 'film/uploads/c.mp4' })
    expect(res.status).toBe(201)
    expect(probe).toHaveBeenCalledWith('http://comfy.test/view?filename=c.mp4&subfolder=film%2Fuploads&type=output')
    const load = Object.values(prompts[0].prompt).find((n) => n.class_type === 'VHS_LoadVideo')!
    expect(load.inputs.frame_load_cap).toBeGreaterThan(0)
    expect(load.inputs.video).toBe('film/uploads/c.mp4 [output]')
  })

  it('renders: an edit of a clip that is too long is refused', async () => {
    comfy()
    probe.mockResolvedValue({ width: 720, height: 1280, frames: 480, hasAudio: true, durationSec: 20 })
    const res = await render({ mode: 'edit', prompt: 'x', seed: 1, editSource: 'film/uploads/c.mp4' })
    expect(res.status).toBe(400)
    // Film Studio's words, not Raccoon's Cut task.
    expect((await res.json()).error).toBe('This clip is 20.0 s; an edit takes up to 15 s. Trim it first.')
    expect(prompts).toHaveLength(0)
  })

  it('renders: an edit while ComfyUI is down answers 502 (retry later), not 400', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED') }))
    probe.mockRejectedValue(new Error('ffprobe: Connection refused'))
    const res = await render({ mode: 'edit', prompt: 'x', seed: 1, editSource: 'film/uploads/c.mp4' })
    expect(res.status).toBe(502)
  })

  it('renders: an unreadable clip with ComfyUI up is a 400', async () => {
    comfy()
    probe.mockRejectedValue(new Error('ffprobe: 404 Not Found'))
    const res = await render({ mode: 'edit', prompt: 'x', seed: 1, editSource: 'film/uploads/c.mp4' })
    expect(res.status).toBe(400)
  })

  it('renders: missing model passes through as 409', async () => {
    comfy(() => Response.json({ node_errors: { '3': { errors: [{ type: 'value_not_in_list', extra_info: { received_value: 'x.safetensors' } }] } } }, { status: 400 }))
    const res = await render(T2V)
    expect(res.status).toBe(409)
    expect((await res.json()).missing).toEqual(['x.safetensors'])
  })
})
