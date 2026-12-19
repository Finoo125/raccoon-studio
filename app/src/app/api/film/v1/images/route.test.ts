import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'
import { workflows } from '@/lib/workflows'

const hw = vi.hoisted(() => ({ vramGb: 31.8 as number | null, size: { width: 1000, height: 1000 } }))
vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy.test' }))
vi.mock('@/lib/settings/settings', () => ({ getSettings: () => ({ comfyuiBaseUrl: 'http://comfy.test' }) }))
vi.mock('@/lib/hardware', () => ({ detectHardware: async () => ({ gpuName: 'GPU', vramGb: hw.vramGb, ramGb: 64, freeDiskGb: 500 }) }))
vi.mock('@/lib/film/progress', async (orig) => ({ ...(await orig<typeof import('@/lib/film/progress')>()), ensureFilmSocket: vi.fn() }))
vi.mock('@/lib/movies/ffprobe', () => ({ probeMedia: vi.fn(async () => ({ ...hw.size, rotation: 0, durationSec: 0, videoDurationSec: 0, hasAudio: false, hasVideo: true })) }))

import { POST } from './route'
import { KREA_POLISH } from '@/lib/workflows/krea-polish'

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>
const KLEIN_BASE = 'flux3-image-klein-int8-convrot.safetensors'
const LISTS: Record<string, [string, string[]]> = {
  UNETLoader: ['unet_name', workflows.map((w) => w.baseModel)],
  CheckpointLoaderSimple: ['ckpt_name', []],
  LoraLoaderModelOnly: ['lora_name', workflows.flatMap((w) => (w.requiredLora ? [w.requiredLora] : []))],
  VAELoader: ['vae_name', ['qwen_image_vae.safetensors']],
  CLIPLoader: ['clip_name', [...workflows.flatMap((w) => (w.enhancerFile ? [w.enhancerFile] : [])), 'qwen3vl_4b_fp8_scaled.safetensors']],
  UpscaleModelLoader: ['model_name', ['4x-UltraSharp.pth']],
  ReActorFaceSwap: ['swap_model', ['inswapper_128.onnx']],
}

let dataDir: string
let prompts: { prompt: Graph }[]
let uploads: FormData[]
function comfy(lists = LISTS) {
  prompts = []
  uploads = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/prompt')) { prompts.push(JSON.parse(String(init!.body))); return Response.json({ prompt_id: `p${prompts.length}`, node_errors: {} }) }
    if (url.endsWith('/upload/image')) {
      const form = init!.body as FormData
      uploads.push(form)
      return Response.json({ name: (form.get('image') as File).name, subfolder: form.get('subfolder'), type: 'input' })
    }
    const node = url.match(/\/object_info\/(\w+)$/)?.[1]
    if (node && lists[node]) return Response.json({ [node]: { input: { required: { [lists[node][0]]: [lists[node][1]] } } } })
    return Response.json({})
  }))
}
const images = (body: unknown) =>
  POST(new NextRequest('http://localhost:3000/api/film/v1/images', { method: 'POST', body: JSON.stringify(body) }))
const nodes = (g: Graph) => Object.values(g)

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-images-'))
  process.env.RACCOON_DATA_DIR = dataDir
  hw.vramGb = 31.8
  hw.size = { width: 1000, height: 1000 }
  delete (globalThis as { __raccoonSubmitState?: unknown }).__raccoonSubmitState
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.RACCOON_DATA_DIR
  fs.rmSync(dataDir, { recursive: true, force: true })
})

describe('POST /api/film/v1/images', () => {
  it('images: count 3 makes 3 jobs with seeds 7, 8, 9', async () => {
    comfy()
    const body = { task: 'new', prompt: 'a red kite', seed: 7, count: 3 }
    const res = await images(body)
    expect(res.status).toBe(201)
    const { jobs } = await res.json()
    expect(jobs).toHaveLength(3)
    expect(jobs.map((j: { recipe: { seed: number } }) => j.recipe.seed)).toEqual([7, 8, 9])
    expect(jobs[0].kind).toBe('image')
    expect(jobs[0].recipe).toMatchObject({ api: 1, kind: 'image', task: 'new', engine: 'qwen21', request: body, dropped: [] })
    expect(jobs[0].recipe.models).toContain('qwen_image_2.1_int8_convrot.safetensors')
    const seeds = prompts.map((p) => nodes(p.prompt).find((n) => n.class_type === 'KSampler')?.inputs.seed)
    expect(seeds).toEqual([7, 8, 9])
  })

  it('images: a sheet on a 5090 posts a qwen21-edit graph', async () => {
    comfy()
    const res = await images({ task: 'sheet', source: 'film/mara.png', seed: 1 })
    expect(res.status).toBe(201)
    const { jobs } = await res.json()
    expect(jobs[0].recipe.engine).toBe('qwen21-edit')
    const g = nodes(prompts[0].prompt)
    expect(g.find((n) => n.class_type === 'UNETLoader')?.inputs.unet_name).toBe('qwen_image_2.1_turbo_int8_convrot.safetensors')
    expect(g.filter((n) => n.class_type === 'LoadImage').map((n) => n.inputs.image)).toEqual(['film/mara.png'])
    expect(String(g.find((n) => n.class_type === 'SaveImage')?.inputs.filename_prefix)).toMatch(new RegExp(`^film/${jobs[0].id}/`))
  })

  it('images: face from card on a Klein lineage is 400', async () => {
    comfy()
    const res = await images({ task: 'face-from-card', source: 'film/a.png', faces: ['film/f.png'], seed: 1, sourceLineage: ['klein'] })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/licen[cs]e/i)
    expect(prompts).toHaveLength(0)
  })

  it('images: face from card posts a swap of the face onto the picture, once', async () => {
    comfy()
    const res = await images({ task: 'face-from-card', source: 'film/a.png', faces: ['film/f.png'], seed: 1, count: 4 })
    expect(res.status).toBe(201)
    expect((await res.json()).jobs).toHaveLength(1)
    expect(nodes(prompts[0].prompt).some((n) => n.class_type === 'ReActorFaceSwap')).toBe(true)
  })

  it('images: engine not installed is 409 with missing', async () => {
    hw.vramGb = 12
    comfy({ ...LISTS, UNETLoader: ['unet_name', LISTS.UNETLoader[1].filter((f) => f !== KLEIN_BASE)] })
    const res = await images({ task: 'angle', source: 'film/a.png', seed: 1 })
    expect(res.status).toBe(409)
    expect((await res.json()).missing).toEqual([KLEIN_BASE])
    expect(prompts).toHaveLength(0)
  })

  it('images: grain: false submits no film grain, Qwen edit and Krea 2, and the recipe says so', async () => {
    comfy()
    const grain = () => prompts.flatMap((p) => nodes(p.prompt)).filter((n) => n.class_type === 'Film Grain').length
    expect((await images({ task: 'change', prompt: 'Change only the pose', source: 'film/a.png', seed: 5 })).status).toBe(201)
    expect(grain()).toBe(1)
    prompts = []
    const res = await images({ task: 'change', prompt: 'Change only the pose', source: 'film/a.png', seed: 5, grain: false })
    expect(res.status).toBe(201)
    expect((await res.json()).jobs[0].recipe.request.grain).toBe(false)
    expect((await images({ task: 'new', prompt: 'a kitchen', seed: 5, model: 'krea2-turbo', grain: false })).status).toBe(201)
    expect(prompts).toHaveLength(2)
    expect(grain()).toBe(0)
  })

  it('images: polish puts the Krea polish into every job of a Qwen picture, with its own seed', async () => {
    comfy()
    const res = await images({ task: 'change', prompt: 'Change only the pose', source: 'film/a.png', seed: 5, count: 2, polish: { words: 'a photo' } })
    expect(res.status).toBe(201)
    const { jobs } = await res.json()
    expect(jobs.map((j: { recipe: { polish: unknown } }) => j.recipe.polish)).toEqual([KREA_POLISH, KREA_POLISH])
    prompts.forEach((p, i) => {
      const g = p.prompt
      const polish = Object.entries(g).filter(([id, n]) => id.startsWith('polish:') && n.class_type === 'KSampler').map(([, n]) => n.inputs.seed)
      expect(polish).toEqual([5 + i, 5 + i])
      expect(nodes(g).find((n) => n.class_type === 'SaveImage')!.inputs.images).toEqual(['polish:grain', 0])
      expect(nodes(g).find((n) => n.class_type === 'CLIPTextEncode' && n.inputs.text === 'a photo')).toBeDefined()
    })
  })

  it('images: polish without UltraSharp is 409 with missing, nothing queued', async () => {
    comfy({ ...LISTS, UpscaleModelLoader: ['model_name', []] })
    const res = await images({ task: 'change', prompt: 'Change only the pose', source: 'film/a.png', seed: 5, polish: { words: 'a photo' } })
    expect(res.status).toBe(409)
    expect((await res.json()).missing).toEqual(['4x-UltraSharp.pth'])
    expect(prompts).toHaveLength(0)
  })

  it('images: a dropped reference is in the recipe', async () => {
    comfy()
    const refs = ['a', 'b', 'c', 'd'].map((n) => ({ file: `film/${n}.png`, role: 'prop' }))
    const res = await images({ task: 'angle', source: 'film/s.png', seed: 1, references: refs })
    const { jobs } = await res.json()
    expect(jobs[0].recipe.dropped).toEqual([{ file: 'film/d.png', role: 'prop' }])
  })

  it('images: invalid is 400', async () => {
    comfy()
    const res = await images({ task: 'new', prompt: 'x', seed: 1, cfg: 9 })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Unknown field: cfg')
  })

  it('images: a character first picture not in the film shape gets the expand follow-up', async () => {
    comfy()
    const refs = [{ file: 'film/mara-sheet.png', role: 'character' }]
    const square = await (await images({ task: 'new', prompt: 'Mara waves', seed: 3, aspect: 16 / 9, shape: 'expand', references: refs })).json()
    expect(square.jobs[0].next).toEqual({ task: 'expand', aspect: 16 / 9, engine: 'z-image-turbo', seed: 3, prompt: 'Mara waves' })
    hw.size = { width: 1600, height: 900 }
    const wide = await (await images({ task: 'new', prompt: 'Mara waves', seed: 3, aspect: 16 / 9, shape: 'expand', references: refs })).json()
    expect(wide.jobs[0].next).toBeUndefined()
  })

  it('images: a keyframe puts its empty film-shaped canvas into ComfyUI first', async () => {
    comfy()
    const res = await images({ task: 'new', prompt: 'Mara cooks', seed: 3, aspect: 16 / 9,
      references: [{ file: 'film/kitchen.png', role: 'place' }, { file: 'film/mara.png', role: 'character' }] })
    expect(res.status).toBe(201)
    expect(uploads).toHaveLength(1)
    expect([(uploads[0].get('image') as File).name, uploads[0].get('subfolder'), uploads[0].get('type'), uploads[0].get('overwrite')])
      .toEqual(['canvas-1360x768.png', 'film', 'input', 'true'])
    const loads = nodes(prompts[0].prompt).filter((n) => n.class_type === 'LoadImage').map((n) => n.inputs.image)
    expect(loads[0]).toBe('film/canvas-1360x768.png')
    expect((await res.json()).jobs[0].next).toBeUndefined()
  })

  it('images: expand to an aspect reads the source size', async () => {
    comfy()
    const res = await images({ task: 'expand', source: 'film/a.png', seed: 1, aspect: 2 })
    expect(res.status).toBe(201)
    const pad = nodes(prompts[0].prompt).find((n) => n.class_type === 'ImagePadForOutpaint')
    expect(pad?.inputs).toMatchObject({ left: 500, right: 500, top: 0, bottom: 0 })
  })

  it('images: ComfyUI down is 502; a request wrong on its own is still 400', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED') }))
    const res = await images({ task: 'new', prompt: 'x', seed: 1 })
    expect(res.status).toBe(502)
    const bad = await images({ task: 'change', prompt: 'x', seed: 1, source: 'film/a.png', shape: 'canvas' })
    expect(bad.status).toBe(400)
    expect(await bad.json()).toEqual({ error: 'shape is for new only' })
  })
})
