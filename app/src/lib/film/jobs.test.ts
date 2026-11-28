import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

vi.mock('./progress', () => ({ FILM_CLIENT_ID: 'raccoon-film', ensureFilmSocket: vi.fn(), filmProgress: () => undefined }))

import { submitFilmJob, getFilmJob, cancelFilmJob, deleteFilmJob, type FilmDeps } from './jobs'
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
})
