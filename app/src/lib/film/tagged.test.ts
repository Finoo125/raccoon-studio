import { describe, it, expect, vi, beforeEach } from 'vitest'
import { taggedRenders } from './tagged'
import type { FilmDeps } from './jobs'

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
type Routes = Record<string, () => Response>
let calls: { url: string; init?: RequestInit }[]

function deps(routes: Routes): FilmDeps {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    calls.push({ url, init })
    const route = Object.keys(routes).find((k) => url.includes(k))
    return route ? routes[route]() : new Response('not found', { status: 404 })
  })
  return { base: 'http://c', outputDir: '', fetcher }
}
const item = (n: number, id: string, film?: object) => [n, id, {}, { client_id: 'raccoon', ...(film ? { film } : {}) }]
const queue = (running: unknown[][], pending: unknown[][]) => () => Response.json({ queue_running: running, queue_pending: pending })
const done = (id: string, film: object, extra: object = {}) => ({
  [id]: { prompt: item(1, id, film), status: { completed: true, status_str: 'success', messages: [] },
    outputs: { '9': { images: [{ filename: 'H3_0001.png', subfolder: 'video\\MinimaxH3', type: 'output' }, { filename: 'H3_0001.mp4', subfolder: 'video\\MinimaxH3', type: 'output' }] } }, ...extra },
})

beforeEach(() => {
  calls = []
  delete (globalThis as { filmRunningSince?: unknown }).filmRunningSince
  delete (globalThis as { filmTaggedHistory?: unknown }).filmTaggedHistory
})

describe('taggedRenders (Film API tagged, design 2026-12-03 §5.2)', () => {
  it('waiting with its place among all waiting prompts', async () => {
    const d = deps({ '/queue': queue([], [item(1, 'p0'), item(2, 'p1', { prefill: A, estimateS: 160 })]), '/history': () => Response.json({}) })
    expect(await taggedRenders([A], d)).toEqual([{ prefill: A, promptId: 'p1', state: 'waiting', position: 2, estimateS: 160 }])
  })

  it('running since Raccoon first saw it', async () => {
    const d = deps({ '/queue': queue([item(0, 'p1', { prefill: A })], []), '/history': () => Response.json({}) })
    expect(await taggedRenders([A], d, 1000)).toEqual([{ prefill: A, promptId: 'p1', state: 'running', runningSince: 1000 }])
    expect((await taggedRenders([A], d, 5000))[0].runningSince).toBe(1000)
  })

  it('a render card’s renders say so, waiting, running and done (batch)', async () => {
    const d = deps({
      '/queue': queue([item(1, 'p1', { prefill: A, batch: true, estimateS: 60 })], [item(2, 'p2', { prefill: A, batch: true }), item(3, 'p3', { prefill: B, batch: 'yes' })]),
      '/history': () => Response.json(done('p0', { prefill: A, batch: true })),
    })
    const got = await taggedRenders([A, B], d)
    expect(got.filter((r) => r.batch).map((r) => [r.promptId, r.state])).toEqual([['p1', 'running'], ['p2', 'waiting'], ['p0', 'done']])
    expect(got.find((r) => r.promptId === 'p3')).not.toHaveProperty('batch')
  })
  it('done with its first video', async () => {
    const d = deps({ '/queue': queue([], []), '/history': () => Response.json(done('p1', { prefill: A, estimateS: 90 })) })
    expect(await taggedRenders([A], d)).toEqual([{ prefill: A, promptId: 'p1', state: 'done', estimateS: 90,
      video: { filename: 'H3_0001.mp4', subfolder: 'video/MinimaxH3' } }])
  })

  it("failed with ComfyUI's error", async () => {
    const d = deps({ '/queue': queue([], []), '/history': () => Response.json({ p1: { prompt: item(1, 'p1', { prefill: A }),
      status: { status_str: 'error', completed: false, messages: [['execution_error', { exception_message: 'out of memory' }]] } } }) })
    expect(await taggedRenders([A], d)).toEqual([{ prefill: A, promptId: 'p1', state: 'failed', error: 'out of memory' }])
  })

  it('interrupted reads Cancelled in Raccoon or ComfyUI', async () => {
    const d = deps({ '/queue': queue([], []), '/history': () => Response.json({ p1: { prompt: item(1, 'p1', { prefill: A }),
      status: { status_str: 'error', completed: false, messages: [['execution_interrupted', {}]] } } }) })
    expect((await taggedRenders([A], d))[0]).toMatchObject({ state: 'failed', error: 'Cancelled in Raccoon or ComfyUI' })
  })

  it('only the asked prefills, newest first', async () => {
    const history = { ...done('p1', { prefill: A }), ...done('p2', { prefill: B }), ...done('p3', { prefill: A }), ...done('p4', {}) }
    const d = deps({ '/queue': queue([], [item(9, 'p9', { prefill: A })]), '/history': () => Response.json(history) })
    expect((await taggedRenders([A], d)).map((r) => r.promptId)).toEqual(['p9', 'p3', 'p1'])
  })

  it('history asks max_items=300 with the read timeout', async () => {
    await taggedRenders([A], deps({ '/queue': queue([], []), '/history': () => Response.json({}) }))
    const h = calls.find((c) => c.url.includes('/history'))!
    expect(h.url).toBe('http://c/history?max_items=300')
    expect(h.init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('history is read again only when the queue changed or 30 s passed (review minor 6)', async () => {
    let q = queue([item(0, 'p1', { prefill: A })], [])
    const d = deps({ '/queue': () => q(), '/history': () => Response.json({}) })
    const reads = () => calls.filter((c) => c.url.includes('/history')).length
    await taggedRenders([A], d, 1000)
    await taggedRenders([A], d, 4000)
    expect(reads()).toBe(1)
    q = queue([], [])
    await taggedRenders([A], d, 7000)
    expect(reads()).toBe(2)
    await taggedRenders([A], d, 36_999)
    expect(reads()).toBe(2)
    await taggedRenders([A], d, 37_000)
    expect(reads()).toBe(3)
  })

  it('ComfyUI unreachable throws', async () => {
    const d: FilmDeps = { base: 'http://c', outputDir: '', fetcher: vi.fn<typeof fetch>(async () => { throw new Error('ECONNREFUSED') }) }
    await expect(taggedRenders([A], d)).rejects.toThrow()
  })
})
