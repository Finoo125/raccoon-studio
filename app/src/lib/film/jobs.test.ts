import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

vi.mock('./progress', () => ({ FILM_CLIENT_ID: 'raccoon-film', ensureFilmSocket: vi.fn(), filmProgress: () => undefined, setFilmPromptEnd: vi.fn() }))
// An edit's windows are made with ffmpeg on disk: here only what the job asks for.
vi.mock('./edits', async (real) => ({ ...(await real<typeof import('./edits')>()), buildWindow: vi.fn() }))

import { submitFilmJob, getFilmJob, cancelFilmJob, deleteFilmJob, type FilmDeps } from './jobs'
import { buildWindow, type FilmEditFollowUp } from './edits'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { greyPng } from './canvas'
import { ensureFilmSocket } from './progress'

const GRAPH = () => ({
  '1': { class_type: 'MiniMaxH3ImageToVideo', inputs: {} },
  '9': { class_type: 'SaveVideo', inputs: { filename_prefix: 'video/MinimaxH3/%year%/x_' } },
})

type Routes = Record<string, (init?: RequestInit) => Response | Promise<Response>>
let dataDir: string
let outputDir: string
let calls: { url: string; body: unknown }[]

/** A ComfyUI answering by path suffix; anything unrouted is a 404. */
function deps(routes: Routes): FilmDeps {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const route = Object.keys(routes).find((k) => url.endsWith(k))
    return route ? routes[route](init) : new Response('not found', { status: 404 })
  })
  return { base: 'http://c', outputDir, fetcher }
}
const down = (): FilmDeps => ({ base: 'http://c', outputDir, fetcher: vi.fn<typeof fetch>(async () => { throw new Error('ECONNREFUSED') }) })
const ACCEPT: Routes = { '/prompt': () => Response.json({ prompt_id: 'p1', node_errors: {} }) }
const posted = (suffix: string) => calls.filter((c) => c.url.endsWith(suffix))

async function submitted(extra: Routes = {}) {
  const r = await submitFilmJob('render', GRAPH(), { seed: 1 }, deps(ACCEPT))
  if (!('job' in r)) throw new Error(r.error)
  calls = []
  return { job: r.job, d: deps({ ...ACCEPT, ...extra }) }
}

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-data-'))
  outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-out-'))
  process.env.RACCOON_DATA_DIR = dataDir
  calls = []
  delete (globalThis as { __raccoonSubmitState?: unknown }).__raccoonSubmitState
})
afterEach(() => {
  delete process.env.RACCOON_DATA_DIR
  fs.rmSync(dataDir, { recursive: true, force: true })
  fs.rmSync(outputDir, { recursive: true, force: true })
})

describe('submitFilmJob', () => {
  it('stores no job and posts nothing when its caller went away while it waited for the GPU', async () => {
    const ctl = new AbortController()
    ctl.abort()
    const r = await submitFilmJob('image', GRAPH(), {}, { ...deps(ACCEPT), signal: ctl.signal })
    expect('error' in r).toBe(true)
    expect(posted('/prompt')).toEqual([])
  })

  it('submits into the job folder and stores a queued job', async () => {
    const r = await submitFilmJob('render', GRAPH(), { seed: 1 }, deps(ACCEPT))
    if (!('job' in r)) throw new Error(r.error)
    expect(r.job.status).toBe('queued')
    expect(r.job.promptId).toBe('p1')
    expect(r.job.recipe).toEqual({ seed: 1 })
    expect(r.job.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    const body = posted('/prompt')[0].body as { prompt: Record<string, { inputs: Record<string, unknown> }>; client_id: string }
    expect(body.client_id).toBe('raccoon-film')
    expect(String(body.prompt['9'].inputs.filename_prefix)).toBe(`film/${r.job.id}/x_`)
    expect((await getFilmJob(r.job.id, deps({})))?.id).toBe(r.job.id)
  })

  it('ComfyUI down: 502 and nothing stored', async () => {
    const r = await submitFilmJob('render', GRAPH(), {}, down())
    expect(r).toMatchObject({ status: 502 })
    expect('error' in r && r.error).toMatch(/not reachable/)
    expect(fs.existsSync(path.join(dataDir, 'film-jobs.json'))).toBe(false)
  })

  it("a refusal gives ComfyUI's or the GPU guard's own words, not its JSON", async () => {
    const held = await submitFilmJob('render', GRAPH(), {}, deps({ '/prompt': () => Response.json({ error: 'KoboldCpp still holds the GPU' }, { status: 409 }) }))
    expect(held).toEqual({ error: 'KoboldCpp still holds the GPU', status: 409 })
    const bad = await submitFilmJob('render', GRAPH(), {}, deps({ '/prompt': () => Response.json({ error: { type: 'prompt_no_outputs', message: 'Prompt has no outputs', details: '' }, node_errors: {} }, { status: 400 }) }))
    expect(bad).toEqual({ error: 'ComfyUI refused the graph: Prompt has no outputs', status: 502 })
  })

  it('missing model: 409 with the file names', async () => {
    const missing = { node_errors: { '3': { errors: [{ type: 'value_not_in_list', extra_info: { received_value: 'x.safetensors' } }] } } }
    const r = await submitFilmJob('render', GRAPH(), {}, deps({ '/prompt': () => Response.json(missing, { status: 400 }) }))
    expect(r).toMatchObject({ status: 409, missing: ['x.safetensors'] })
  })

  it('other refusal: 502 with ComfyUI\'s words', async () => {
    const r = await submitFilmJob('render', GRAPH(), {}, deps({ '/prompt': () => new Response('invalid prompt', { status: 400 }) }))
    expect(r).toMatchObject({ status: 502, error: expect.stringContaining('invalid prompt') })
  })

  it('node_errors on 200: dequeued and refused', async () => {
    const half = { prompt_id: 'p1', node_errors: { '3': { class_type: 'VAELoader', errors: [{ message: 'Value not in list' }] } } }
    const r = await submitFilmJob('render', GRAPH(), {}, deps({ '/prompt': () => Response.json(half) }))
    expect(r).toMatchObject({ status: 422, error: expect.stringContaining('VAELoader') })
    expect(posted('/queue')[0].body).toEqual({ delete: ['p1'] })
  })
})

describe('getFilmJob', () => {
  it('done: files with forward slashes', async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({ p1: { status: { completed: true, status_str: 'success' },
        outputs: { '9': { images: [{ filename: 'a.mp4', subfolder: 'film\\J', type: 'output' }] } } } }),
    })
    const got = await getFilmJob(job.id, d)
    expect(got?.status).toBe('done')
    expect(got?.files).toEqual(['film/J/a.mp4'])
    expect(got?.endedAt).toBeTypeOf('number')
    // Terminal: read back as stored, without asking ComfyUI again.
    calls = []
    expect((await getFilmJob(job.id, deps({})))?.status).toBe('done')
    expect(calls).toHaveLength(0)
  })

  it('running from the queue', async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({}),
      '/queue': () => Response.json({ queue_running: [[0, 'p1']], queue_pending: [] }),
    })
    const got = await getFilmJob(job.id, d)
    expect(got?.status).toBe('running')
    expect(got?.startedAt).toBeTypeOf('number')
  })

  it('queued while pending', async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({}),
      '/queue': () => Response.json({ queue_running: [[0, 'other']], queue_pending: [[1, 'p1']] }),
    })
    expect((await getFilmJob(job.id, d))?.status).toBe('queued')
  })

  it('lost job', async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({}),
      '/queue': () => Response.json({ queue_running: [], queue_pending: [] }),
    })
    const got = await getFilmJob(job.id, d)
    expect(got?.status).toBe('error')
    expect(got?.error).toMatch(/lost/)
  })

  it('a job that finishes between the two reads is done, not lost', async () => {
    let reads = 0
    const { job, d } = await submitted({
      '/history/p1': () => Response.json(reads++ === 0 ? {} : { p1: { status: { completed: true, status_str: 'success' }, outputs: {} } }),
      '/queue': () => Response.json({ queue_running: [], queue_pending: [] }),
    })
    expect((await getFilmJob(job.id, d))?.status).toBe('done')
  })

  it('an error ComfyUI recorded', async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({ p1: { status: { status_str: 'error', messages: [['execution_error', { exception_message: 'CUDA out of memory' }]] } } }),
    })
    expect(await getFilmJob(job.id, d)).toMatchObject({ status: 'error', error: 'CUDA out of memory' })
  })

  it('ComfyUI unreachable while reading: the job stays as it was', async () => {
    const { job } = await submitted()
    expect((await getFilmJob(job.id, down()))?.status).toBe('queued')
  })

  it('unknown id → null', async () => {
    expect(await getFilmJob('3f0b0e8e-0000-4000-8000-000000000000', deps({}))).toBeNull()
  })
})

describe('getFilmJob, the details', () => {
  it('polling an active job keeps the progress socket open (a Raccoon restart loses it)', async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({}),
      '/queue': () => Response.json({ queue_running: [[0, 'p1']], queue_pending: [] }),
    })
    vi.mocked(ensureFilmSocket).mockClear()
    await getFilmJob(job.id, d)
    expect(ensureFilmSocket).toHaveBeenCalledWith('http://c')
  })

  it("times come from ComfyUI's own history timestamps", async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({ p1: { status: { completed: true, status_str: 'success',
        messages: [['execution_start', { timestamp: 1000 }], ['execution_cached', { timestamp: 1001 }], ['execution_success', { timestamp: 50000 }]] },
      outputs: {} } }),
    })
    const got = await getFilmJob(job.id, d)
    expect(got?.startedAt).toBe(1000)
    expect(got?.endedAt).toBe(50000)
  })

  it('every status read carries a timeout', async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({}),
      '/queue': () => Response.json({ queue_running: [[0, 'p1']], queue_pending: [] }),
    })
    await getFilmJob(job.id, d)
    const inits = vi.mocked(d.fetcher).mock.calls.map(([, init]) => init)
    expect(inits.length).toBeGreaterThan(0)
    for (const init of inits) expect(init?.signal).toBeInstanceOf(AbortSignal)
  })
})

describe('a poll in flight', () => {
  /** Routes whose /history answer waits until `release()` — a poll that is still out when the user acts. */
  function slowPoll() {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const d = deps({
      '/history/p1': async () => { await gate; return Response.json({}) },
      '/queue': () => Response.json({ queue_running: [[0, 'p1']], queue_pending: [] }),
    })
    return { d, release }
  }
  const quick = () => deps({
    '/history/p1': () => Response.json({}),
    '/queue': (init) => init?.method === 'POST' ? new Response('') : Response.json({ queue_running: [], queue_pending: [[1, 'p1']] }),
  })

  it('does not overwrite a cancel', async () => {
    const { job } = await submitted()
    const { d, release } = slowPoll()
    const poll = getFilmJob(job.id, d)
    expect((await cancelFilmJob(job.id, quick()))?.status).toBe('cancelled')
    release()
    expect((await poll)?.status).toBe('cancelled')
    expect((await getFilmJob(job.id, deps({})))?.status).toBe('cancelled')
  })

  it('does not bring a deleted job back', async () => {
    const { job } = await submitted()
    const { d, release } = slowPoll()
    const poll = getFilmJob(job.id, d)
    expect(await deleteFilmJob(job.id, quick())).toBe(true)
    release()
    await poll
    expect(await getFilmJob(job.id, deps({}))).toBeNull()
  })
})

describe('getFilmJob, ComfyUI forgot the job', () => {
  it('a finished take on disk is done, not lost', async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({}),
      '/queue': () => Response.json({ queue_running: [], queue_pending: [] }),
    })
    fs.mkdirSync(path.join(outputDir, 'film', job.id), { recursive: true })
    fs.writeFileSync(path.join(outputDir, 'film', job.id, '153012-MinimaxH3_00001_.mp4'), 'x')
    const got = await getFilmJob(job.id, d)
    expect(got?.status).toBe('done')
    expect(got?.files).toEqual([`film/${job.id}/153012-MinimaxH3_00001_.mp4`])
  })

  it('an interrupted prompt says so, not "an error"', async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({ p1: { status: { status_str: 'error', completed: false,
        messages: [['execution_start', {}], ['execution_interrupted', { prompt_id: 'p1' }]] } } }),
    })
    const got = await getFilmJob(job.id, d)
    expect(got?.status).toBe('error')
    expect(got?.error).toMatch(/Interrupted in ComfyUI/)
  })
})

describe('cancelFilmJob', () => {
  it('cancel running interrupts only that prompt', async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({}),
      '/queue': () => Response.json({ queue_running: [[0, 'p1']], queue_pending: [] }),
      '/interrupt': () => new Response(''),
    })
    const got = await cancelFilmJob(job.id, d)
    expect(got?.status).toBe('cancelled')
    expect(posted('/interrupt').map((c) => c.body)).toEqual([{ prompt_id: 'p1' }])
  })

  it('cancel queued deletes from the queue', async () => {
    const { job, d } = await submitted({
      '/history/p1': () => Response.json({}),
      '/queue': (init) => init?.method === 'POST' ? new Response('') : Response.json({ queue_running: [], queue_pending: [[1, 'p1']] }),
    })
    const got = await cancelFilmJob(job.id, d)
    expect(got?.status).toBe('cancelled')
    expect(posted('/queue').map((c) => c.body).filter(Boolean)).toEqual([{ delete: ['p1'] }])
    // It may have started since the status read: interrupt it by id too (a no-op if it has not).
    expect(posted('/interrupt').map((c) => c.body)).toEqual([{ prompt_id: 'p1' }])
  })

  it('cancelled even when ComfyUI is down', async () => {
    const { job } = await submitted()
    expect((await cancelFilmJob(job.id, down()))?.status).toBe('cancelled')
  })
})

describe('deleteFilmJob', () => {
  it('delete removes the folder and the record', async () => {
    const { job } = await submitted()
    const done = deps({
      '/history/p1': () => Response.json({ p1: { status: { completed: true, status_str: 'success' }, outputs: {} } }),
    })
    await getFilmJob(job.id, done)
    fs.mkdirSync(path.join(outputDir, 'film', job.id), { recursive: true })
    fs.writeFileSync(path.join(outputDir, 'film', job.id, 'a.mp4'), 'x')
    expect(await deleteFilmJob(job.id, done)).toBe(true)
    expect(fs.existsSync(path.join(outputDir, 'film', job.id))).toBe(false)
    expect(await getFilmJob(job.id, done)).toBeNull()
    expect(await deleteFilmJob(job.id, done)).toBe(false)
  })
})

describe('a follow-up step (expand to the film shape)', () => {
  const NEXT = { task: 'expand' as const, aspect: 16 / 9, engine: 'z-image-turbo', seed: 7, prompt: 'Mara waves' }
  const done = (id: string, file: string, start = 1000) => () => Response.json({ [id]: { status: { completed: true, status_str: 'success',
    messages: [['execution_start', { timestamp: start }], ['execution_success', { timestamp: start + 10 }]] },
  outputs: { '9': { images: [{ filename: file, subfolder: `film/${jobId}`, type: 'output' }] } } } })
  const list = (node: string, field: string, names: string[]) => () => Response.json({ [node]: { input: { required: { [field]: [names] } } } })
  const COMFY: Routes = {
    '/object_info/UNETLoader': list('UNETLoader', 'unet_name', ['z_image_turbo_bf16.safetensors']),
    '/object_info/CheckpointLoaderSimple': list('CheckpointLoaderSimple', 'ckpt_name', []),
    '/object_info/LoraLoaderModelOnly': list('LoraLoaderModelOnly', 'lora_name', []),
    '/object_info/VAELoader': list('VAELoader', 'vae_name', []),
    '/object_info/CLIPLoader': list('CLIPLoader', 'clip_name', []),
    '/object_info/UpscaleModelLoader': list('UpscaleModelLoader', 'model_name', []),
    '/object_info/ReActorFaceSwap': () => Response.json({}),
    // The done picture, as ComfyUI's /view serves it (…&type=output).
    'type=output': () => new Response(new Uint8Array(greyPng(1000, 1000))),
  }
  let jobId = ''
  let prompts: string[] = []
  const queue: Routes = { '/prompt': () => Response.json({ prompt_id: prompts.shift(), node_errors: {} }) }

  async function withNext(extra: Routes = {}) {
    prompts = ['p1', 'p2']
    const r = await submitFilmJob('image', GRAPH(), { seed: 7 }, deps(queue), NEXT)
    if (!('job' in r)) throw new Error(r.error)
    jobId = r.job.id
    calls = []
    return { job: r.job, d: deps({ ...COMFY, ...queue, ...extra }) }
  }
  type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>
  const graphs = () => posted('/prompt').map((c) => Object.values((c.body as { prompt: Graph }).prompt))

  it('a done step with next submits the follow-up', async () => {
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png') })
    const got = await getFilmJob(job.id, d)
    expect(got).toMatchObject({ status: 'queued', promptId: 'p2', steps: ['p1'] })
    expect(got?.next).toBeUndefined()
    // The recipe tells what made the picture, both steps: the expand's engine, shape, seed and model files too.
    expect(got?.recipe).toMatchObject({ seed: 7, expand: { engine: 'z-image-turbo', aspect: 16 / 9, seed: 7, models: ['z_image_turbo_bf16.safetensors'] } })
    const [g] = graphs()
    expect(g.find((n) => n.class_type === 'LoadImage')?.inputs.image).toBe(`film/${job.id}/a.png [output]`)
    // 1000×1000 to 16:9: 778 px more width, split over both sides.
    expect(g.find((n) => n.class_type === 'ImagePadForOutpaint')?.inputs).toMatchObject({ left: 389, right: 389, top: 0, bottom: 0 })
    const save = g.find((n) => n.class_type === 'SaveImage')
    expect(String(save?.inputs.filename_prefix)).toMatch(new RegExp(`^film/${job.id}/`))
  })

  it('the job is done only after the follow-up', async () => {
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png', 1000), '/history/p2': () => Response.json({}),
      '/queue': () => Response.json({ queue_running: [], queue_pending: [[1, 'p2']] }) })
    await getFilmJob(job.id, d)
    expect((await getFilmJob(job.id, d))?.status).toBe('queued')
    const end = deps({ '/history/p2': done('p2', 'b.png', 5000) })
    const got = await getFilmJob(job.id, end)
    expect(got).toMatchObject({ status: 'done', files: [`film/${job.id}/b.png`], steps: ['p1'] })
    // The job's time runs from the first step's start, which Film Studio's estimates learn from.
    expect(got?.startedAt).toBe(1000)
    expect(got?.endedAt).toBe(5010)
  })

  it('a failed first step submits nothing', async () => {
    const { job, d } = await withNext({ '/history/p1': () => Response.json({ p1: { status: { status_str: 'error', completed: false,
      messages: [['execution_error', { exception_message: 'boom', node_type: 'KSampler' }]] } } }) })
    expect((await getFilmJob(job.id, d))?.status).toBe('error')
    expect(posted('/prompt')).toHaveLength(0)
  })

  it('a cancelled job submits nothing', async () => {
    const { job, d } = await withNext({ '/history/p1': () => Response.json({}),
      '/queue': (init) => init?.method === 'POST' ? new Response('') : Response.json({ queue_running: [], queue_pending: [[1, 'p1']] }) })
    expect((await cancelFilmJob(job.id, d))?.status).toBe('cancelled')
    expect((await getFilmJob(job.id, deps({ ...COMFY, ...queue, '/history/p1': done('p1', 'a.png') })))?.status).toBe('cancelled')
    expect(posted('/prompt')).toHaveLength(0)
  })

  it("the follow-up's submit failing → error, first file kept", async () => {
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png'), '/prompt': () => new Response('out of memory', { status: 500 }) })
    const got = await getFilmJob(job.id, d)
    expect(got).toMatchObject({ status: 'error', files: [`film/${job.id}/a.png`] })
    expect(got?.error).toMatch(/expand/i)
  })

  it("a cancel during the follow-up cancels the follow-up's prompt", async () => {
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png'), '/history/p2': () => Response.json({}),
      '/queue': (init) => init?.method === 'POST' ? new Response('') : Response.json({ queue_running: [[0, 'p2']], queue_pending: [] }),
      '/interrupt': () => new Response('') })
    await getFilmJob(job.id, d)
    calls = []
    expect((await cancelFilmJob(job.id, d))?.status).toBe('cancelled')
    expect(posted('/interrupt').map((c) => c.body)).toEqual([{ prompt_id: 'p2' }])
  })

  it('the follow-up reads its picture through ComfyUI, with a timeout', async () => {
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png') })
    await getFilmJob(job.id, d)
    const view = vi.mocked(d.fetcher).mock.calls.find(([url]) => String(url).includes('/view?'))
    expect(String(view?.[0])).toContain(`subfolder=film%2F${job.id}`)
    expect(view?.[1]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('a picture ComfyUI cannot serve fails the follow-up, it never hangs the job', async () => {
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png'), 'type=output': () => new Response('gone', { status: 404 }) })
    const got = await getFilmJob(job.id, d)
    expect(got).toMatchObject({ status: 'error', files: [`film/${job.id}/a.png`] })
    expect(posted('/prompt')).toHaveLength(0)
  })

  it('a follow-up that fails while rendering keeps the first picture', async () => {
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png') })
    await getFilmJob(job.id, d)
    const failed = deps({ '/history/p2': () => Response.json({ p2: { status: { status_str: 'error', completed: false,
      messages: [['execution_error', { exception_message: 'out of memory', node_type: 'KSampler' }]] } } }) })
    expect(await getFilmJob(job.id, failed)).toMatchObject({ status: 'error', files: [`film/${job.id}/a.png`] })
  })

  it('a cancel during the follow-up keeps the first picture', async () => {
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png'), '/history/p2': () => Response.json({}),
      '/queue': (init) => init?.method === 'POST' ? new Response('') : Response.json({ queue_running: [[0, 'p2']], queue_pending: [] }),
      '/interrupt': () => new Response('') })
    await getFilmJob(job.id, d)
    expect(await cancelFilmJob(job.id, d)).toMatchObject({ status: 'cancelled', files: [`film/${job.id}/a.png`] })
  })

  it('a cancel that lands while the follow-up is being submitted keeps the first picture', async () => {
    let release!: () => void
    const held = new Promise<void>((r) => { release = r })
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png'), '/interrupt': () => new Response(''),
      '/queue': (init) => init?.method === 'POST' ? new Response('') : Response.json({ queue_running: [], queue_pending: [] }),
      '/prompt': async () => { await held; return Response.json({ prompt_id: 'p2', node_errors: {} }) } })
    const poll = getFilmJob(job.id, d)
    await vi.waitFor(() => expect(posted('/prompt')).toHaveLength(1))
    expect(await cancelFilmJob(job.id, d)).toMatchObject({ status: 'cancelled', files: [`film/${job.id}/a.png`] })
    release()
    expect(await poll).toMatchObject({ status: 'cancelled', files: [`film/${job.id}/a.png`] })
    expect(posted('/interrupt').map((c) => c.body)).toContainEqual({ prompt_id: 'p2' })
  })

  it('ComfyUI losing the expand step keeps the first picture as an error, not a done picture', async () => {
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png') })
    await getFilmJob(job.id, d)
    fs.mkdirSync(path.join(outputDir, 'film', job.id), { recursive: true })
    fs.writeFileSync(path.join(outputDir, 'film', job.id, 'a.png'), 'x')
    const lost = deps({ '/history/p2': () => Response.json({}), '/queue': () => Response.json({ queue_running: [], queue_pending: [] }) })
    const got = await getFilmJob(job.id, lost)
    expect(got).toMatchObject({ status: 'error', files: [`film/${job.id}/a.png`] })
    expect(got?.error).toMatch(/expand/)
  })

  it('ComfyUI restarted after the expand saved: done with the expanded picture', async () => {
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png') })
    await getFilmJob(job.id, d)
    fs.mkdirSync(path.join(outputDir, 'film', job.id), { recursive: true })
    for (const f of ['a.png', 'b.png']) fs.writeFileSync(path.join(outputDir, 'film', job.id, f), 'x')
    const lost = deps({ '/history/p2': () => Response.json({}), '/queue': () => Response.json({ queue_running: [], queue_pending: [] }) })
    expect(await getFilmJob(job.id, lost)).toMatchObject({ status: 'done', files: [`film/${job.id}/b.png`] })
  })

  it('two polls at once submit the follow-up once', async () => {
    const { job, d } = await withNext({ '/history/p1': done('p1', 'a.png') })
    await Promise.all([getFilmJob(job.id, d), getFilmJob(job.id, d)])
    expect(posted('/prompt')).toHaveLength(1)
  })

  it('a poll that read the job before another stored the follow-up does not submit it again over it', async () => {
    let release!: () => void
    const held = new Promise<void>((r) => { release = r })
    let reads = 0
    const { job, d } = await withNext({
      '/history/p1': async () => { if (reads++ === 0) await held; return done('p1', 'a.png')() },
      '/queue': (init) => init?.method === 'POST' ? new Response('') : Response.json({ queue_running: [], queue_pending: [] }),
      '/interrupt': () => new Response(''),
    })
    prompts = ['p2', 'p3']
    const stale = getFilmJob(job.id, d) // reads the job, then waits on ComfyUI's history
    await vi.waitFor(() => expect(reads).toBe(1))
    expect(await getFilmJob(job.id, d)).toMatchObject({ status: 'queued', promptId: 'p2' })
    release()
    expect(await stale).toMatchObject({ promptId: 'p2' })
    expect((await getFilmJob(job.id, deps({ '/history/p2': () => Response.json({}),
      '/queue': () => Response.json({ queue_running: [], queue_pending: [[1, 'p2']] }) })))?.promptId).toBe('p2')
    // The stale poll submits nothing of its own: one follow-up went to ComfyUI.
    expect(posted('/prompt')).toHaveLength(1)
    expect(posted('/queue').map((c) => c.body)).not.toContainEqual({ delete: ['p3'] })
  })
})

describe('an edit over a run, window by window', () => {
  const SOURCES = ['film/a/t1.mp4', 'film/b/t2.mp4', 'film/c/t3.mp4']
  const PARAMS = { mode: 'edit', prompt: 'Golden hour' } as VideoGenerationParams
  const step = (at: number, more: Partial<FilmEditFollowUp> = {}): FilmEditFollowUp => ({ task: 'edit', params: PARAMS, sources: SOURCES, at, ...more })
  let jobId = ''
  let prompts: string[] = []
  const queue: Routes = { '/prompt': () => Response.json({ prompt_id: prompts.shift(), node_errors: {} }) }
  const done = (id: string, file?: string) => () => Response.json({ [id]: { status: { completed: true, status_str: 'success', messages: [] },
    outputs: file ? { '9': { images: [{ filename: file, subfolder: `film/${jobId}`, type: 'output' }] } } : {} } })
  const failed = (id: string, message: string) => () => Response.json({ [id]: { status: { status_str: 'error', completed: false,
    messages: [[message.startsWith('Interrupted') ? 'execution_interrupted' : 'execution_error', { exception_message: message }]] } } })
  const waiting = (id: string): Routes => ({ [`/history/${id}`]: () => Response.json({}), '/queue': () => Response.json({ queue_running: [], queue_pending: [[1, id]] }) })

  beforeEach(() => {
    vi.mocked(buildWindow).mockReset()
    vi.mocked(buildWindow).mockImplementation(async (_id, f) => ({ graph: GRAPH(), ...(f.at + 1 < f.sources.length ? { next: step(f.at + 1) } : {}) }))
  })

  async function started(next: FilmEditFollowUp, extra: Routes = {}) {
    prompts = ['p1', 'p2', 'p3', 'p4']
    const r = await submitFilmJob('edit', GRAPH(), { seed: 5 }, deps(queue), next)
    if (!('job' in r)) throw new Error(r.error)
    jobId = r.job.id
    calls = []
    return { job: r.job, d: deps({ ...queue, ...extra }) }
  }

  it('each finished window starts the next, carrying its clip; the job lists the clips in order and is done after the last', async () => {
    const { job } = await started(step(1))
    expect(await getFilmJob(job.id, deps({ ...queue, '/history/p1': done('p1', 'w1.mp4') })))
      .toMatchObject({ status: 'queued', promptId: 'p2', files: [`film/${job.id}/w1.mp4`], steps: ['p1'], next: step(2) })
    expect(vi.mocked(buildWindow).mock.calls[0].slice(0, 2)).toEqual([job.id, step(1, { carry: { clip: `film/${job.id}/w1.mp4`, source: SOURCES[0] } })])
    expect(await getFilmJob(job.id, deps(waiting('p2')))).toMatchObject({ status: 'queued', files: [`film/${job.id}/w1.mp4`] })
    expect(await getFilmJob(job.id, deps({ ...queue, '/history/p2': done('p2', 'w2.mp4') }))).toMatchObject({ promptId: 'p3' })
    expect(vi.mocked(buildWindow).mock.calls[1][1].carry).toEqual({ clip: `film/${job.id}/w2.mp4`, source: SOURCES[1] })
    const last = await getFilmJob(job.id, deps({ '/history/p3': done('p3', 'w3.mp4') }))
    expect(last).toMatchObject({ status: 'done', files: ['w1', 'w2', 'w3'].map((w) => `film/${job.id}/${w}.mp4`), steps: ['p1', 'p2'] })
    expect(last?.next).toBeUndefined()
  })

  it('a window that cannot start ends the job with the finished ones kept', async () => {
    const { job } = await started(step(1))
    vi.mocked(buildWindow).mockResolvedValueOnce({ error: 'film/b/t2.mp4 is not in ComfyUI’s output folder' })
    expect(await getFilmJob(job.id, deps({ ...queue, '/history/p1': done('p1', 'w1.mp4') }))).toMatchObject({
      status: 'error', error: 'Window 2 could not start: film/b/t2.mp4 is not in ComfyUI’s output folder', files: [`film/${job.id}/w1.mp4`],
    })
    expect(posted('/prompt')).toEqual([])
  })

  it('a window that saved no clip starts nothing more, also after earlier windows (the clips stay in step)', async () => {
    const { job } = await started(step(1))
    expect(await getFilmJob(job.id, deps({ ...queue, '/history/p1': done('p1') }))).toMatchObject({ status: 'error', error: 'Window 2 could not start: window 1 saved no clip' })
    expect(buildWindow).not.toHaveBeenCalled()

    const later = await started(step(1))
    await getFilmJob(later.job.id, deps({ ...queue, '/history/p1': done('p1', 'w1.mp4') }))
    expect(await getFilmJob(later.job.id, deps({ ...queue, '/history/p2': done('p2') }))).toMatchObject({
      status: 'error', error: 'Window 3 could not start: window 2 saved no clip', files: [`film/${later.job.id}/w1.mp4`],
    })
    expect(buildWindow).toHaveBeenCalledTimes(1)
  })

  it('a window after the first has its own start time; the job keeps the first one', async () => {
    const { job } = await started(step(1))
    const first = await getFilmJob(job.id, deps({ '/history/p1': () => Response.json({}), '/queue': () => Response.json({ queue_running: [[0, 'p1']], queue_pending: [] }) }))
    expect(first?.stepStartedAt).toBeUndefined()
    await getFilmJob(job.id, deps({ ...queue, '/history/p1': done('p1', 'w1.mp4') }))
    const before = Date.now()
    const second = await getFilmJob(job.id, deps({ '/history/p2': () => Response.json({}), '/queue': () => Response.json({ queue_running: [[0, 'p2']], queue_pending: [] }) }))
    expect(second).toMatchObject({ status: 'running', startedAt: first?.startedAt })
    expect(second?.stepStartedAt).toBeGreaterThanOrEqual(before)
  })

  it('a poll that read ComfyUI before another poll started the next window builds nothing again', async () => {
    const { job } = await started(step(1))
    let answer: () => void = () => {}
    const late = new Promise<void>((res) => { answer = res })
    // B reads the job (window 1 running), then waits on ComfyUI; A meanwhile starts window 2.
    const b = getFilmJob(job.id, deps({ ...queue, '/history/p1': async () => { await late; return done('p1', 'w1.mp4')() } }))
    await getFilmJob(job.id, deps({ ...queue, '/history/p1': done('p1', 'w1.mp4') }))
    answer()
    expect(await b).toMatchObject({ status: 'queued', promptId: 'p2' })
    expect(buildWindow).toHaveBeenCalledTimes(1)
  })

  it('Swap person: a face found swaps it; no face renders unswapped; an interrupt stops the job', async () => {
    const face = step(0, { face: 'film/p.png' })
    const found = await started(face)
    expect(await getFilmJob(found.job.id, deps({ ...queue, '/history/p1': done('p1') }))).toMatchObject({ status: 'queued', promptId: 'p2', files: [] })
    expect(vi.mocked(buildWindow).mock.calls[0][1]).toEqual(step(0, { params: { ...PARAMS, editFaceChecked: 'film/p.png' } }))

    vi.mocked(buildWindow).mockClear()
    const none = await started(face)
    const got = await getFilmJob(none.job.id, deps({ ...queue, '/history/p1': failed('p1', 'RaccoonDetectFaces: no face found in this frame') }))
    expect(got).toMatchObject({ status: 'queued', promptId: 'p2' })
    expect(got?.error).toBeUndefined()
    // The job says so, to its end (B-13).
    const said = { warning: 'Rendered without the face swap: no face was found in the picture of the person' }
    expect(got).toMatchObject(said)
    expect(await getFilmJob(none.job.id, deps({ ...queue, '/history/p2': done('p2', 'w1.mp4') }))).toMatchObject(said)
    expect(vi.mocked(buildWindow).mock.calls[0][1]).toEqual(step(0))

    vi.mocked(buildWindow).mockClear()
    const stopped = await started(face)
    expect(await getFilmJob(stopped.job.id, deps({ ...queue, '/history/p1': failed('p1', 'Interrupted') }))).toMatchObject({ status: 'error' })
    expect(buildWindow).not.toHaveBeenCalled()
  })

  it('Swap person: a face found says nothing; a failed check names its reason (B-13)', async () => {
    const found = await started(step(0, { face: 'film/p.png' }))
    expect((await getFilmJob(found.job.id, deps({ ...queue, '/history/p1': done('p1') })))?.warning).toBeUndefined()
    const broken = await started(step(0, { face: 'film/p.png' }))
    expect(await getFilmJob(broken.job.id, deps({ ...queue, '/history/p1': failed('p1', 'CUDA out of memory') })))
      .toMatchObject({ status: 'queued', warning: 'Rendered without the face swap: the face check failed (CUDA out of memory)' })
  })

  it('Swap person: its own face crop goes after the check and with the job, another job’s stays (B-05)', async () => {
    const comfy = fs.mkdtempSync(path.join(os.tmpdir(), 'film-comfy-'))
    process.env.COMFYUI_DIR = comfy
    try {
      fs.mkdirSync(path.join(comfy, 'input'))
      const crop = (id: string) => path.join(comfy, 'input', `film_edit_face_${id}_0.png`)
      const a = (await started(step(0, { face: 'film/p.png' }))).job.id
      const b = (await started(step(0, { face: 'film/p.png' }))).job.id
      for (const id of [a, b]) fs.writeFileSync(crop(id), 'x')
      await getFilmJob(a, deps({ ...queue, '/history/p1': done('p1') }))
      expect([a, b].map((id) => fs.existsSync(crop(id)))).toEqual([false, true])
      await deleteFilmJob(b, deps({ ...waiting('p1'), '/interrupt': () => new Response('') }))
      expect(fs.existsSync(crop(b))).toBe(false)
    } finally {
      delete process.env.COMFYUI_DIR
      fs.rmSync(comfy, { recursive: true, force: true })
    }
  })

  it('a cancel between windows starts nothing: the job ends with the finished ones', async () => {
    const { job } = await started(step(1))
    const cancelled = await cancelFilmJob(job.id, deps({ ...queue, '/history/p1': done('p1', 'w1.mp4') }))
    expect(cancelled).toMatchObject({ status: 'cancelled', files: [`film/${job.id}/w1.mp4`] })
    expect(cancelled?.next).toBeUndefined()
    expect(buildWindow).not.toHaveBeenCalled()
    expect(posted('/prompt')).toEqual([])
  })

  it('a cancel stops the run; ComfyUI losing a window keeps the finished ones', async () => {
    const { job } = await started(step(1), { '/queue': () => new Response(''), '/interrupt': () => new Response('') })
    await getFilmJob(job.id, deps({ ...queue, '/history/p1': done('p1', 'w1.mp4') }))
    const cancelled = await cancelFilmJob(job.id, deps({ ...waiting('p2'), '/interrupt': () => new Response('') }))
    expect(cancelled).toMatchObject({ status: 'cancelled', files: [`film/${job.id}/w1.mp4`] })
    expect(await getFilmJob(job.id, deps({ '/history/p2': done('p2', 'w2.mp4') }))).toMatchObject({ status: 'cancelled' })

    const lost = await started(step(1))
    await getFilmJob(lost.job.id, deps({ ...queue, '/history/p1': done('p1', 'w1.mp4') }))
    fs.mkdirSync(path.join(outputDir, 'film', lost.job.id, '.windows'), { recursive: true })
    fs.writeFileSync(path.join(outputDir, 'film', lost.job.id, 'w1.mp4'), 'x')
    const empty = deps({ '/history/p2': () => Response.json({}), '/queue': () => Response.json({ queue_running: [], queue_pending: [] }) })
    expect(await getFilmJob(lost.job.id, empty)).toMatchObject({
      status: 'error', error: 'ComfyUI lost a window (was it restarted?); the finished ones are kept', files: [`film/${lost.job.id}/w1.mp4`],
    })
  })
})
