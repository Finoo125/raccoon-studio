import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'

vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy.test' }))
vi.mock('@/lib/film/progress', async (orig) => ({ ...(await orig<typeof import('@/lib/film/progress')>()), ensureFilmSocket: vi.fn() }))

import { POST } from './route'
import { putPrefill } from '@/lib/film/prefills'
import { saveRenderSettings } from '@/lib/film/batch'
import { H3_PRISM } from '@/lib/workflows/minimax-h3'

type Posted = { prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }>; extra_data?: { film?: { prefill: string; estimateS?: number; batch?: boolean } } }
let dataDir: string
let posted: Posted[]
let n = 0
/** ComfyUI: `/prompt` answers `answer`, the UNET list is `unets`, the card is `card` (name, GB). */
function comfy(answer: () => Response = () => Response.json({ prompt_id: `p${++n}`, node_errors: {} }), unets: string[] = [], card: readonly [string, number] = ['NVIDIA GeForce RTX 5090', 32]) {
  posted = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/prompt')) { posted.push(JSON.parse(String(init!.body))); return answer() }
    if (url.endsWith('/object_info/UNETLoader')) return Response.json({ UNETLoader: { input: { required: { unet_name: [unets] } } } })
    if (url.endsWith('/system_stats')) return Response.json({ devices: [{ name: `cuda:0 ${card[0]} : cudaMallocAsync`, vram_total: card[1] * 1024 ** 3 }] })
    return new Response('{}')
  }))
}
const start = (id: string, body: unknown) =>
  POST(new NextRequest(`http://localhost:3000/api/film/v1/prefills/${id}/renders`, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })
const PREFILL = { prompt: 'She turns to the door.', durationSeconds: 6, orientation: 'landscape' as const, references: [{ file: 'film/r.png', role: 'character' as const }] }

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-batch-route-'))
  process.env.RACCOON_DATA_DIR = dataDir
  delete (globalThis as { __raccoonSubmitState?: unknown }).__raccoonSubmitState
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.RACCOON_DATA_DIR
  fs.rmSync(dataDir, { recursive: true, force: true })
})

describe('POST /api/film/v1/prefills/<id>/renders (render card)', () => {
  it('renders the prefill N times with the form’s settings, each its own seed, tagged like the form’s renders', async () => {
    comfy()
    saveRenderSettings({ videoModel: 'minimax-h3', rife: true, filmGrain: true, h3Checkpoint: 'base' }, 0.01)
    const id = putPrefill(PREFILL)
    const res = await start(id, { takes: 2 })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.renders).toHaveLength(2)
    expect(body.estimateS).toBeGreaterThan(0)
    expect(posted).toHaveLength(2)
    for (const p of posted) {
      expect(p.extra_data?.film).toMatchObject({ prefill: id, batch: true })
      expect(p.extra_data?.film?.estimateS).toBeGreaterThan(0)
      const nodes = Object.values(p.prompt)
      // The form's finishing passes ride along (a draft has none), and it saves where the form saves.
      expect(nodes.map((x) => x.class_type)).toContain('RIFEInterpolation')
      expect(nodes.some((x) => String(x.inputs.filename_prefix ?? '').startsWith('film/'))).toBe(false)
    }
    const seeds = posted.map((p) => JSON.stringify(p.prompt).match(/"(?:noise_)?seed":(\d+)/)?.[1])
    expect(new Set(seeds).size).toBe(2)
  })
  it('look: the skin switches and the grain of this render, over the form’s (POV films)', async () => {
    comfy()
    saveRenderSettings({ videoModel: 'minimax-h3', filmGrain: true, realismLora: false, matteSkin: false }, null)
    const id = putPrefill(PREFILL)
    const res = await start(id, { takes: 1, look: { realismLora: true, matteSkin: true, filmGrain: false } })
    expect(res.status).toBe(201)
    const g = JSON.stringify(posted[0].prompt)
    expect(g).toContain('h3-realism-people')
    expect(g).toContain('MMH3-RealismSlider')
    expect(g).not.toContain('Film Grain')
    expect((await start(id, { takes: 1, look: { turbo: true } })).status).toBe(400)
    expect((await start(id, { takes: 1, look: { matteSkin: 'yes' } })).status).toBe(400)
    expect(posted).toHaveLength(1)
  })
  it('asks for one form render first, refuses an unknown prefill and a bad count', async () => {
    comfy()
    const id = putPrefill(PREFILL)
    const none = await start(id, { takes: 1 })
    expect(none.status).toBe(409)
    expect((await none.json()).error).toMatch(/video form first/)
    saveRenderSettings({ videoModel: 'minimax-h3' }, null)
    expect((await start('0'.repeat(32), { takes: 1 })).status).toBe(404)
    expect((await start(id, { takes: 5 })).status).toBe(400)
    expect((await start(id, { takes: 1.5 })).status).toBe(400)
    const ok = await start(id, { takes: 1 })
    expect((await ok.json()).estimateS).toBeNull()
    expect(posted).toHaveLength(1)
  })
  it('a model file the settings name is gone: says to download it, or make one take with Create video', async () => {
    const missing = { '4': { class_type: 'UNETLoader', errors: [{ type: 'value_not_in_list', extra_info: { input_name: 'unet_name', received_value: 'gone.safetensors' } }] } }
    comfy(() => Response.json({ error: { type: 'prompt_outputs_failed_validation' }, node_errors: missing }, { status: 400 }))
    saveRenderSettings({ videoModel: 'minimax-h3' }, null)
    const res = await start(putPrefill(PREFILL), { takes: 1 })
    const body = await res.json()
    expect(body.missing).toEqual(['gone.safetensors'])
    expect(body.error).toMatch(/isn't downloaded.*make one take with Create video/)
  })
  it('PRISM renders from the file the form would pick: the card decides when both are on disk (review minor 3)', async () => {
    const unet = async (card: readonly [string, number]) => {
      comfy(undefined, [H3_PRISM.ckpt, H3_PRISM.compactCkpt], card)
      saveRenderSettings({ videoModel: 'minimax-h3', h3Checkpoint: 'prism' }, null)
      expect((await start(putPrefill(PREFILL), { takes: 1 })).status).toBe(201)
      return Object.values(posted[0].prompt).find((x) => x.class_type === 'UNETLoader')?.inputs.unet_name
    }
    expect(await unet(['NVIDIA GeForce RTX 4080', 16])).toBe(H3_PRISM.compactCkpt)
    expect(await unet(['NVIDIA GeForce RTX 5090', 32])).toBe(H3_PRISM.ckpt)
  })
  it('a refusal after some renders went in answers those too', async () => {
    let calls = 0
    comfy(() => (++calls === 2 ? Response.json({ error: 'Prompt outputs failed validation' }, { status: 400 }) : Response.json({ prompt_id: 'p-ok', node_errors: {} })))
    saveRenderSettings({ videoModel: 'minimax-h3' }, null)
    const res = await start(putPrefill(PREFILL), { takes: 3 })
    expect(res.status).toBe(502)
    expect(await res.json()).toMatchObject({ renders: ['p-ok'] })
  })
})
