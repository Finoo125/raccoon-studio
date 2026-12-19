import { afterEach, describe, expect, it, vi } from 'vitest'
import path from 'path'
import { NextRequest } from 'next/server'

vi.mock('@/lib/addons/guard', () => ({ assertEntitled: async () => null }))
const probed = { durationSec: 2, width: 800, height: 544, hasAudio: false, rotation: 0, fps: 24 }
vi.mock('@/lib/movies/ffprobe', async (real) => ({ ...(await real<typeof import('@/lib/movies/ffprobe')>()), probeMedia: async () => probed }))
let boxes: unknown[] = [null, null, null]
vi.mock('@/lib/video-edit/face-mask', () => ({ maskBoxes: async () => boxes }))
const { PROJECTS_DIR } = await import('@/lib/movies/projects')
const { POST } = await import('./route')

const post = (part: object = {}) => POST(new NextRequest('http://localhost/api/movies/p/face', { method: 'POST', body: JSON.stringify({ path: path.join(PROJECTS_DIR, 'p', 'a.mp4'), ...part }) }), { params: Promise.resolve({ id: 'p' }) })
const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

describe('POST /api/movies/[id]/face', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('without SAM 3.1 it answers 409', async () => {
    vi.stubGlobal('fetch', async (url: string) => answer(url.includes('object_info') ? { CheckpointLoaderSimple: { input: { required: { ckpt_name: [['sdxl.safetensors']] } } } } : {}))
    const res = await post()
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ missing: 'sam' })
  })

  it('no face answers 422 with the message', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('object_info')) return answer({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [['sam3.1_multiplex_fp16.safetensors']] } } } })
      if (url.endsWith('/prompt')) return answer({ prompt_id: 'q1' })
      return answer({ q1: { status: { status_str: 'success', completed: true }, outputs: { 'face:save': { gifs: [{ filename: 'x.mkv', subfolder: 'video-editing-faces', type: 'output' }] } } } })
    })
    const res = await post()
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'No face found in this clip' })
  })

  it('reads a phone clip stored sideways at its upright size (review #7)', async () => {
    Object.assign(probed, { width: 1920, height: 1080, rotation: 90 })
    let graph: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {}
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      if (url.includes('object_info')) return answer({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [['sam3.1_multiplex_fp16.safetensors']] } } } })
      if (url.endsWith('/prompt')) { graph = JSON.parse(init!.body!).prompt; return answer({ prompt_id: 'q1' }) }
      return answer({ q1: { status: { status_str: 'success', completed: true }, outputs: { 'face:save': { gifs: [{ filename: 'x.mkv', subfolder: 'video-editing-faces', type: 'output' }] } } } })
    })
    await post()
    Object.assign(probed, { width: 800, height: 544, rotation: 0 })
    const load = Object.values(graph).find((n) => n.class_type === 'VHS_LoadVideoPath')!
    expect([load.inputs.custom_width, load.inputs.custom_height]).toEqual([360, 640])
  })

  it('looks only through the part of a long clip that is in the film, and answers in the file\'s own time (B-55)', async () => {
    Object.assign(probed, { durationSec: 600 })
    boxes = Array.from({ length: 480 }, () => ({ x0: 0.2, y0: 0.2, x1: 0.4, y1: 0.4 }))
    let graph: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {}
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      if (url.includes('object_info')) return answer({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [['sam3.1_multiplex_fp16.safetensors']] } } } })
      if (url.endsWith('/prompt')) { graph = JSON.parse(init!.body!).prompt; return answer({ prompt_id: 'q1' }) }
      return answer({ q1: { status: { status_str: 'success', completed: true }, outputs: { 'face:save': { gifs: [{ filename: 'x.mkv', subfolder: 'video-editing-faces', type: 'output' }] } } } })
    })
    const { path: found } = await (await post({ fromSec: 100, toSec: 110 })).json()
    expect(graph['face:load'].inputs).toMatchObject({ force_rate: 0, skip_first_frames: 95 * 24, frame_load_cap: 20 * 24 })
    expect(found[0].atSec).toBeCloseTo(95, 3)
    await post({ fromSec: 0, toSec: 600 })
    expect(graph['face:load'].inputs).toMatchObject({ force_rate: 6, skip_first_frames: 0, frame_load_cap: 0 })
    Object.assign(probed, { durationSec: 2 })
    boxes = [null, null, null]
  })

  it('refuses a path outside the projects and the output folder', async () => {
    const res = await POST(new NextRequest('http://localhost/api/movies/p/face', { method: 'POST', body: JSON.stringify({ path: 'C:/Windows/x.mp4' }) }), { params: Promise.resolve({ id: 'p' }) })
    expect(res.status).toBe(400)
  })
})
