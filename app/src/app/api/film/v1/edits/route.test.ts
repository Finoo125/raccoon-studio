import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'

vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy.test' }))
vi.mock('@/lib/film/progress', async (orig) => ({ ...(await orig<typeof import('@/lib/film/progress')>()), ensureFilmSocket: vi.fn() }))
vi.mock('@/lib/video/probe-source', () => ({
  probeEditSource: async () => ({ width: 608, height: 1056, durationSec: 5, frames: 120, hasAudio: true }),
}))
const ffmpeg = vi.fn(async (args: string[]) => { fs.writeFileSync(args.at(-1)!, 'x') })
vi.mock('@/lib/movies/run-ffmpeg', () => ({ runFfmpeg: (args: string[]) => ffmpeg(args) }))

import { POST } from './route'

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>
let dataDir: string
let out: string
let prompts: Graph[]
function comfy(answer: () => Response = () => Response.json({ prompt_id: 'p', node_errors: {} }), swap: boolean | 'timeout' = true) {
  prompts = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/prompt')) { prompts.push(JSON.parse(String(init!.body)).prompt); return answer() }
    if (url.endsWith('/object_info/RaccoonVideoFaceSwap')) {
      if (swap === 'timeout') throw new DOMException('timed out', 'TimeoutError')
      return Response.json(swap ? { RaccoonVideoFaceSwap: {} } : {})
    }
    return new Response('{}')
  }))
}
const edit = (body: unknown) => POST(new NextRequest('http://localhost:3000/api/film/v1/edits', { method: 'POST', body: JSON.stringify(body) }))
const jobFolders = () => fs.readdirSync(path.join(out, 'film')).filter((f) => f.length === 36)

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-edits-data-'))
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'film-edits-out-'))
  process.env.RACCOON_DATA_DIR = dataDir
  process.env.COMFYUI_OUTPUT_DIR = out
  for (const f of ['a/t1.mp4', 'b/t2.mp4']) {
    fs.mkdirSync(path.join(out, 'film', path.dirname(f)), { recursive: true })
    fs.writeFileSync(path.join(out, 'film', f), 'x')
  }
  ffmpeg.mockClear()
  delete (globalThis as { __raccoonSubmitState?: unknown }).__raccoonSubmitState
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.RACCOON_DATA_DIR
  delete process.env.COMFYUI_OUTPUT_DIR
  fs.rmSync(dataDir, { recursive: true, force: true })
  fs.rmSync(out, { recursive: true, force: true })
})

const RUN = { sources: ['film/a/t1.mp4', 'film/b/t2.mp4'], task: 'relight', words: 'Golden hour', seed: 5 }

describe('POST /api/film/v1/edits', () => {
  it('starts window 1 of the run and keeps window 2 for later', async () => {
    comfy()
    const res = await edit(RUN)
    expect(res.status).toBe(201)
    const { job } = await res.json()
    expect(job).toMatchObject({ kind: 'edit', status: 'queued', files: [], next: { task: 'edit', at: 1, sources: RUN.sources } })
    expect(job.recipe).toMatchObject({ api: 1, kind: 'edit', request: RUN, seed: 5 })
    const load = Object.values(prompts[0]).find((n) => n.class_type === 'VHS_LoadVideo')!
    expect(load.inputs.video).toBe(`film/${job.id}/.windows/w1.mp4 [output]`)
    expect(fs.existsSync(path.join(out, 'film', job.id, '.windows', 'w1.mp4'))).toBe(true)
  })

  it('Swap person starts with its face check when the face swap is installed, else with window 1', async () => {
    comfy()
    const swap = { ...RUN, task: 'swap-person', words: 'woman, red hair', picture: 'film/p.png' }
    const { job } = await (await edit(swap)).json()
    expect(Object.values(prompts[0]).map((n) => n.class_type)).toEqual(['LoadImage', 'RaccoonDetectFaces'])
    expect(job.next).toMatchObject({ at: 0, face: 'film/p.png' })
    expect(ffmpeg).not.toHaveBeenCalled()
    comfy(undefined, false)
    const plain = await (await edit(swap)).json()
    expect(plain.job.next).toMatchObject({ at: 1 })
    expect(plain.job.next.face).toBeUndefined()
    // It renders, and the job says what is missing from it (B-13).
    expect(job.warning).toBeUndefined()
    expect(plain.job.warning).toBe('Rendered without the face swap: Raccoon’s face swap is not installed in ComfyUI')
  })

  it('Swap person is refused when ComfyUI does not say whether it has the face swap (B-13)', async () => {
    comfy(undefined, 'timeout')
    const res = await edit({ ...RUN, task: 'swap-person', words: 'woman, red hair', picture: 'film/p.png' })
    expect(res.status).toBe(502)
    expect((await res.json()).error).toMatch(/did not say whether it has the face swap/)
    expect(prompts).toEqual([])
    expect(ffmpeg).not.toHaveBeenCalled()
  })

  it('each job has a face crop of its own (B-05)', async () => {
    comfy()
    const swap = { ...RUN, task: 'swap-person', words: 'woman, red hair', picture: 'film/p.png' }
    const ids = [(await (await edit(swap)).json()).job.id, (await (await edit(swap)).json()).job.id]
    expect(prompts.map((g) => Object.values(g)[1].inputs.name_prefix)).toEqual(ids.map((id) => `film_edit_face_${id}`))
  })

  it('refuses a run that cannot render before anything is made', async () => {
    comfy()
    expect(await (await edit({ ...RUN, task: 'swap-person' })).json()).toEqual({ error: 'Swap person needs a picture of the person.' })
    expect(await (await edit({ ...RUN, sources: ['film/a/t1.mp4', 'film/c/gone.mp4'] })).json())
      .toEqual({ error: "Not in ComfyUI's output folder: film/c/gone.mp4" })
    expect(ffmpeg).not.toHaveBeenCalled()
    expect(prompts).toEqual([])
  })

  it('ComfyUI refusing window 1 leaves no job folder behind', async () => {
    comfy(() => new Response('down', { status: 500 }))
    const res = await edit(RUN)
    expect(res.status).toBe(502)
    expect(ffmpeg).toHaveBeenCalledTimes(1)
    expect(jobFolders()).toEqual([])
  })
})
