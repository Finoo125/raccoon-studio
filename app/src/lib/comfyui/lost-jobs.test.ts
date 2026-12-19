import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
const { checkJobs, MISSES, STOPPED } = await import('./lost-jobs')
const { useQueueStore } = await import('./queue')

/** What ComfyUI answers through the app; null = it does not answer (502). */
let queue: unknown
let history: Record<string, unknown>
const job = () => useQueueStore.getState().jobs[0]
const add = (kind: 'image' | 'video' | 'audio' = 'image') => useQueueStore.getState().addJob('p1', 'w', 'Z-Image', 'x', { prompt: 'x' } as never, kind)

beforeEach(() => {
  useQueueStore.setState({ jobs: [] })
  queue = { queue_running: [], queue_pending: [] }
  history = {}
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/comfyui/queue') return queue ? Response.json(queue) : new Response('{}', { status: 502 })
    if (url.startsWith('/api/comfyui/history/')) return Response.json(history)
    return new Response('{}')
  }))
})

describe('checkJobs (B-49)', () => {
  it('asks nothing while no job runs', async () => {
    await checkJobs()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([['ComfyUI does not answer', null], ['ComfyUI came back without the job', { queue_running: [], queue_pending: [] }]])(
    '%s: the job ends with a message, not at the first miss', async (_, q) => {
      add('video')
      queue = q
      for (let i = 1; i < MISSES; i++) await checkJobs()
      expect(job().status).toBe('pending')
      await checkJobs()
      expect(job()).toMatchObject({ status: 'error', error: STOPPED })
    })

  it('a job ComfyUI still holds is left alone, and its misses start over', async () => {
    add()
    queue = null
    for (let i = 1; i < MISSES; i++) await checkJobs()
    queue = { queue_running: [[0, 'p1']], queue_pending: [] }
    await checkJobs()
    queue = null
    await checkJobs()
    expect(job().status).toBe('pending')
  })

  it('a job that finished while the socket was away gets its result', async () => {
    add('audio')
    history = { p1: { status: { status_str: 'success' }, outputs: { 9: { audio: [{ filename: 'a.flac', subfolder: '', type: 'output' }] } } } }
    await checkJobs()
    expect(job().status).toBe('done')
    expect(job().outputImages[0]).toContain('a.flac')
  })

  it('a job that failed meanwhile says why', async () => {
    add()
    history = { p1: { status: { status_str: 'error', messages: [['execution_error', { exception_message: 'boom' }]] }, outputs: {} } }
    await checkJobs()
    expect(job()).toMatchObject({ status: 'error', error: 'boom' })
  })

  it('Raccoon itself not answering says nothing about the job', async () => {
    add()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    for (let i = 0; i < MISSES + 1; i++) await checkJobs()
    expect(job().status).toBe('pending')
  })
})
