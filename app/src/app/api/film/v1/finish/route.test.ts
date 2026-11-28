import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'

vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy.test' }))
vi.mock('@/lib/film/progress', async (orig) => ({ ...(await orig<typeof import('@/lib/film/progress')>()), ensureFilmSocket: vi.fn() }))

import { POST } from './route'

let dataDir: string
let prompts: { prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }> }[]
const finish = (body: unknown) =>
  POST(new NextRequest('http://localhost:3000/api/film/v1/finish', { method: 'POST', body: JSON.stringify(body) }))

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-finish-'))
  process.env.RACCOON_DATA_DIR = dataDir
  prompts = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/prompt')) { prompts.push(JSON.parse(String(init!.body))); return Response.json({ prompt_id: 'p', node_errors: {} }) }
    return new Response('{}')
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.RACCOON_DATA_DIR
  fs.rmSync(dataDir, { recursive: true, force: true })
})

describe('POST /api/film/v1/finish', () => {
  it('finish: submits a finish graph', async () => {
    const res = await finish({ clip: 'film/uploads/c.mp4', rife: false })
    expect(res.status).toBe(201)
    const { job } = await res.json()
    expect(job.kind).toBe('finish')
    expect(job.recipe).toEqual({ api: 1, kind: 'finish', request: { clip: 'film/uploads/c.mp4', rife: false }, models: [] })
    const nodes = Object.values(prompts[0].prompt)
    expect(nodes.map((n) => n.class_type)).toContain('RTXVideoSuperResolution')
    expect(nodes.map((n) => n.class_type)).not.toContain('RIFEInterpolation')
    expect(nodes.find((n) => n.class_type === 'LoadVideo')!.inputs.file).toBe('film/uploads/c.mp4 [output]')
    expect(String(nodes.find((n) => n.class_type === 'SaveVideo')!.inputs.filename_prefix)).toBe(`film/${job.id}/Finish_`)
  })

  it('finish: a clip outside film/ is refused', async () => {
    expect((await finish({ clip: '../x.mp4' })).status).toBe(400)
    expect(prompts).toHaveLength(0)
  })
})
