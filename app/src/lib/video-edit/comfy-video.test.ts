import { afterEach, describe, expect, test, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

vi.mock('@/lib/comfyui/server-state', () => ({ getComfyUIBase: () => 'http://comfy' }))
vi.mock('@/lib/video/clip-root', () => ({ clipPath: () => null }))
const { runComfyVideo } = await import('./comfy-video')

type Call = { url: string; body?: unknown }
function comfy(history: () => unknown) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined })
    if (url.endsWith('/prompt')) return new Response(JSON.stringify({ prompt_id: 'q1' }))
    if (url.includes('/history/')) return new Response(JSON.stringify(history()))
    if (url.includes('/view')) return new Response(new Uint8Array([1, 2, 3]))
    return new Response('{}')
  })
  return calls
}

describe('runComfyVideo', () => {
  afterEach(() => vi.unstubAllGlobals())
  const out = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-')), 'o.mp4')

  test('posts the graph straight to the queue and fetches what it saved', async () => {
    const calls = comfy(() => ({ q1: { status: { completed: true, status_str: 'success' }, outputs: { s: { images: [{ filename: 'f.mp4', subfolder: 'x', type: 'output' }] } } } }))
    const file = out()
    await runComfyVideo({ n: { class_type: 'X', inputs: {} } }, file, { what: 'Upscale', timeoutMs: 60_000, pollMs: 1 })
    expect(calls[0]).toEqual({ url: 'http://comfy/prompt', body: { prompt: { n: { class_type: 'X', inputs: {} } } } })
    expect([...fs.readFileSync(file)]).toEqual([1, 2, 3])
  })

  test("takes what ComfyUI saved, never the loader's own entry (LoadVideo reports its input first)", async () => {
    const calls = comfy(() => ({ q1: { status: { completed: true, status_str: 'success' }, outputs: {
      'fin:load': { images: [{ filename: 'pass.mp4', subfolder: 'video-editing-finish', type: 'input' }] },
      'fin:save': { images: [{ filename: 'done_00001_.mp4', subfolder: 'video-editing-finish', type: 'output' }] },
    } } }))
    await runComfyVideo({}, out(), { what: 'Upscale', timeoutMs: 60_000, pollMs: 1 })
    expect(calls.find((c) => c.url.includes('/view'))?.url).toContain('filename=done_00001_.mp4')
  })

  test('a cancel takes the prompt back (out of the queue, interrupted by its id) and rejects', async () => {
    const calls = comfy(() => ({}))
    const stop = new AbortController()
    const run = runComfyVideo({}, out(), { what: 'Upscale', timeoutMs: 60_000, pollMs: 1, signal: stop.signal })
    setTimeout(() => stop.abort(), 20)
    await expect(run).rejects.toThrow(/cancelled/i)
    expect(calls).toContainEqual({ url: 'http://comfy/queue', body: { delete: ['q1'] } })
    expect(calls).toContainEqual({ url: 'http://comfy/interrupt', body: { prompt_id: 'q1' } })
  })

  test('a job that takes too long is taken back too, and says so', async () => {
    const calls = comfy(() => ({}))
    await expect(runComfyVideo({}, out(), { what: 'Smooth slow motion', timeoutMs: 30, pollMs: 1 })).rejects.toThrow('Smooth slow motion took too long in ComfyUI')
    expect(calls).toContainEqual({ url: 'http://comfy/interrupt', body: { prompt_id: 'q1' } })
  })

  test("ComfyUI's error is passed on", async () => {
    comfy(() => ({ q1: { status: { status_str: 'error', messages: [['execution_error', { exception_message: 'CUDA out of memory' }]] } } }))
    await expect(runComfyVideo({}, out(), { what: 'Upscale', timeoutMs: 60_000, pollMs: 1 })).rejects.toThrow('Upscale failed in ComfyUI: CUDA out of memory')
  })
})

describe('ComfyUI going away (long-film round, item 12)', () => {
  afterEach(() => vi.unstubAllGlobals())
  const out = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-')), 'o.mp4')
  /** A ComfyUI whose history and queue answer as given; a function that throws is a ComfyUI that does not answer. */
  function server(history: () => unknown, queue: () => unknown) {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/prompt')) return new Response(JSON.stringify({ prompt_id: 'q1' }))
      if (url.includes('/history/')) return new Response(JSON.stringify(history()))
      if (url.endsWith('/queue')) return new Response(JSON.stringify(queue()))
      return new Response('{}')
    })
  }

  test('ComfyUI that stops answering fails the job instead of waiting for the timeout', async () => {
    server(() => { throw new Error('ECONNREFUSED') }, () => { throw new Error('ECONNREFUSED') })
    await expect(runComfyVideo({}, out(), { what: 'Upscale', timeoutMs: 30 * 60_000, pollMs: 1 })).rejects.toThrow('Upscale stopped: ComfyUI no longer answers')
  })

  test('a job ComfyUI forgot (in neither its queue nor its history) fails', async () => {
    server(() => ({}), () => ({ queue_running: [], queue_pending: [] }))
    await expect(runComfyVideo({}, out(), { what: 'Upscale', timeoutMs: 30 * 60_000, pollMs: 1 })).rejects.toThrow('Upscale stopped: ComfyUI lost the job (was it restarted?)')
  })

  test('a job still waiting in the queue keeps waiting until it is done', async () => {
    let polls = 0
    server(
      () => (++polls < 25 ? {} : { q1: { status: { completed: true, status_str: 'success' }, outputs: { s: { images: [{ filename: 'f.mp4', type: 'output' }] } } } }),
      () => ({ queue_running: [[0, 'other']], queue_pending: [[1, 'q1']] }),
    )
    await runComfyVideo({}, out(), { what: 'Upscale', timeoutMs: 30 * 60_000, pollMs: 1 })
    expect(polls).toBe(25)
  })
})
