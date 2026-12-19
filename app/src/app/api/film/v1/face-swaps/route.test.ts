import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'

vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy.test' }))
vi.mock('@/lib/film/progress', async (orig) => ({ ...(await orig<typeof import('@/lib/film/progress')>()), ensureFilmSocket: vi.fn() }))

import { POST } from './route'

type Node = { class_type: string; inputs: Record<string, unknown> }
let dataDir: string
let prompts: { prompt: Record<string, Node> }[]
let info: unknown
const node = (models: string[], occluders: string[]) => ({ RaccoonVideoFaceSwap: { input: { required: { occlusion: [occluders] }, optional: { swap_model: [models] } } } })
const swap = (body: unknown) => POST(new NextRequest('http://localhost:3000/api/film/v1/face-swaps', { method: 'POST', body: JSON.stringify(body) }))
const ask = { clip: 'video/FilmStudio/2026-12-15/a.mp4', faces: [{ picture: 'film/after.png', reference: 'film/before.png' }] }

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-swap-'))
  process.env.RACCOON_DATA_DIR = dataDir
  prompts = []
  info = node(['hyperswap_1a_256.onnx', 'inswapper_128.onnx'], ['off', 'xseg_1.onnx'])
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/prompt')) { prompts.push(JSON.parse(String(init!.body))); return Response.json({ prompt_id: 'p', node_errors: {} }) }
    if (url.includes('/object_info/')) return Response.json(info)
    return new Response('{}')
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.RACCOON_DATA_DIR
  fs.rmSync(dataDir, { recursive: true, force: true })
})

describe('POST /api/film/v1/face-swaps', () => {
  it('swaps with InSwapper at 768 px, the occluder and a near-lossless file', async () => {
    const res = await swap(ask)
    expect(res.status).toBe(201)
    const { job } = await res.json()
    expect(job.kind).toBe('face-swap')
    const nodes = Object.values(prompts[0].prompt)
    const one = (c: string) => nodes.find((n) => n.class_type === c)!.inputs
    expect(one('LoadVideo').file).toBe('video/FilmStudio/2026-12-15/a.mp4 [output]')
    expect(one('RaccoonVideoFaceSwap')).toMatchObject({ swap_model: 'inswapper_128.onnx', pixel_boost: '768x768', occlusion: 'xseg_1.onnx', strict: false })
    expect(nodes.filter((n) => n.class_type === 'LoadImage').map((n) => n.inputs.image)).toEqual(['film/before.png', 'film/after.png'])
    expect(one('SaveVideo')).toMatchObject({ format: 'mp4', 'format.codec.encoding.crf': 12 })
    expect(String(one('SaveVideo').filename_prefix)).toContain(`film/${job.id}/`)
  })

  it('the picture is its own reference, and no occluder is fine', async () => {
    info = node(['inswapper_128.onnx'], ['off'])
    expect((await swap({ ...ask, faces: [{ picture: 'film/a.png' }] })).status).toBe(201)
    const nodes = Object.values(prompts[0].prompt)
    expect(nodes.filter((n) => n.class_type === 'LoadImage').map((n) => n.inputs.image)).toEqual(['film/a.png', 'film/a.png'])
    expect(nodes.find((n) => n.class_type === 'RaccoonVideoFaceSwap')!.inputs.occlusion).toBe('off')
  })

  it('says which model is missing, and that the node is', async () => {
    info = node(['hyperswap_1a_256.onnx'], ['off'])
    const res = await swap(ask)
    expect(res.status).toBe(409)
    expect((await res.json()).missing).toEqual(['inswapper_128.onnx'])
    info = {}
    expect((await swap(ask)).status).toBe(409)
    expect(prompts).toHaveLength(0)
  })

  it('refuses a clip outside the output folder, no face, five faces, a face from elsewhere', async () => {
    for (const bad of [{ ...ask, clip: '../x.mp4' }, { ...ask, faces: [] }, { ...ask, faces: Array(5).fill({ picture: 'film/a.png' }) }, { ...ask, faces: [{ picture: 'C:/a.png' }] }, { ...ask, faces: [null] }, null]) {
      expect((await swap(bad)).status).toBe(400)
    }
  })
})
