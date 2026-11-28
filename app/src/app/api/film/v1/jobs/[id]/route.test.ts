import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'

vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy.test' }))
vi.mock('@/lib/film/progress', async (orig) => ({ ...(await orig<typeof import('@/lib/film/progress')>()), ensureFilmSocket: vi.fn() }))

import { GET, DELETE } from './route'
import { POST as CANCEL } from './cancel/route'
import { GET as PREVIEW } from './preview/route'
import { submitFilmJob } from '@/lib/film/jobs'
import { onFilmMessage, onFilmPreview } from '@/lib/film/progress'

let dataDir: string
let outputDir: string
let history: Record<string, unknown>
let queue: { queue_running: unknown[][]; queue_pending: unknown[][] }

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const req = (id: string, method = 'GET') => new NextRequest(`http://localhost:3000/api/film/v1/jobs/${id}`, { method })

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-jobs-route-'))
  outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-jobs-out-'))
  process.env.RACCOON_DATA_DIR = dataDir
  process.env.COMFYUI_OUTPUT_DIR = outputDir
  history = {}
  queue = { queue_running: [], queue_pending: [[1, 'p1']] }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'p1', node_errors: {} })
    if (url.includes('/history/')) return Response.json(history)
    if (url.endsWith('/queue') && init?.method !== 'POST') return Response.json(queue)
    return new Response('')
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.RACCOON_DATA_DIR
  delete process.env.COMFYUI_OUTPUT_DIR
  fs.rmSync(dataDir, { recursive: true, force: true })
  fs.rmSync(outputDir, { recursive: true, force: true })
})

async function aJob() {
  const r = await submitFilmJob('render', { '9': { class_type: 'SaveVideo', inputs: { filename_prefix: 'x_' } } }, {})
  if (!('job' in r)) throw new Error(r.error)
  return r.job
}
const UNKNOWN = '3f0b0e8e-0000-4000-8000-000000000000'

describe('/api/film/v1/jobs/[id]', () => {
  it('jobs: GET maps files to view URLs', async () => {
    const job = await aJob()
    history = { p1: { status: { completed: true, status_str: 'success' }, outputs: { '9': { images: [{ filename: 'a.mp4', subfolder: 'film/J', type: 'output' }] } } } }
    const res = await GET(req(job.id), ctx(job.id))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.job.status).toBe('done')
    expect(body.files).toEqual([{ name: 'a.mp4', url: '/api/comfyui/view?filename=a.mp4&subfolder=film%2FJ&type=output' }])
  })

  it('jobs: non-UUID id', async () => {
    for (const id of ['..%2Fx', '../x', 'abc']) {
      expect((await GET(req('x'), ctx(id))).status).toBe(400)
      expect((await DELETE(req('x', 'DELETE'), ctx(id))).status).toBe(400)
      expect((await CANCEL(req('x', 'POST'), ctx(id))).status).toBe(400)
      expect((await PREVIEW(req('x'), ctx(id))).status).toBe(400)
    }
  })

  it('jobs: unknown UUID', async () => {
    expect((await GET(req(UNKNOWN), ctx(UNKNOWN))).status).toBe(404)
    expect((await DELETE(req(UNKNOWN, 'DELETE'), ctx(UNKNOWN))).status).toBe(404)
    expect((await CANCEL(req(UNKNOWN, 'POST'), ctx(UNKNOWN))).status).toBe(404)
    expect((await PREVIEW(req(UNKNOWN), ctx(UNKNOWN))).status).toBe(404)
  })

  it('DELETE removes the job and its folder', async () => {
    const job = await aJob()
    fs.mkdirSync(path.join(outputDir, 'film', job.id), { recursive: true })
    const res = await DELETE(req(job.id, 'DELETE'), ctx(job.id))
    expect(res.status).toBe(204)
    expect(fs.existsSync(path.join(outputDir, 'film', job.id))).toBe(false)
    expect((await GET(req(job.id), ctx(job.id))).status).toBe(404)
  })

  it('cancel: a queued job comes back cancelled', async () => {
    const job = await aJob()
    const res = await CANCEL(req(job.id, 'POST'), ctx(job.id))
    expect(res.status).toBe(200)
    expect((await res.json()).job.status).toBe('cancelled')
  })

  it('preview: none → 204, then the latest frame', async () => {
    const job = await aJob()
    expect((await PREVIEW(req(job.id), ctx(job.id))).status).toBe(204)
    queue = { queue_running: [[0, 'p1']], queue_pending: [] }
    onFilmMessage({ type: 'executing', data: { prompt_id: 'p1', node: '5' } })
    onFilmPreview(new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }))
    const res = await PREVIEW(req(job.id), ctx(job.id))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('image/jpeg')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xd8, 0xff]))
    onFilmMessage({ type: 'executing', data: { prompt_id: 'p1', node: null } })
  })
})
