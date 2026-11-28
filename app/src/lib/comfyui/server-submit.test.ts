import { describe, it, expect, vi, beforeEach } from 'vitest'
import { postPrompt } from './server-submit'

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

/** A ComfyUI that accepts every graph; `/free` answers 200. A Response body is single-read, so one per call. */
const comfy = (answer: () => Response = () => ok({ prompt_id: 'p', node_errors: {} })) =>
  vi.fn<typeof fetch>(async (url) => (String(url).endsWith('/prompt') ? answer() : new Response('{}')))

const BASE = 'http://c'
const freeCalls = (f: ReturnType<typeof comfy>) => f.mock.calls.filter(([u]) => u === `${BASE}/free`).length
const graph = (nodes: Record<string, { class_type: string; inputs: Record<string, unknown> }>) => ({ prompt: nodes })
const ckpt = (name: string) => graph({ '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: name } } })
const H3 = graph({ '1': { class_type: 'MiniMaxH3ImageToVideo', inputs: {} } })
const UTILITY = graph({ '1': { class_type: 'SaveImage', inputs: {} } })

beforeEach(() => {
  delete (globalThis as { __raccoonSubmitState?: unknown }).__raccoonSubmitState
})

describe('postPrompt', () => {
  it('flushes only when the weights change', async () => {
    const f = comfy()
    await postPrompt(BASE, ckpt('modelA.safetensors'), f)
    await postPrompt(BASE, ckpt('modelA.safetensors'), f)
    // A utility graph with no model loaders must neither flush nor forget A.
    await postPrompt(BASE, UTILITY, f)
    expect(freeCalls(f)).toBe(0)

    await postPrompt(BASE, ckpt('modelB.safetensors'), f)
    expect(freeCalls(f)).toBe(1)
    const urls = f.mock.calls.map(([u]) => u)
    expect(urls.indexOf(`${BASE}/free`)).toBeLessThan(urls.lastIndexOf(`${BASE}/prompt`))
    expect(JSON.parse(f.mock.calls[urls.indexOf(`${BASE}/free`)][1]!.body as string))
      .toEqual({ unload_models: true, free_memory: true })
  })

  it('flushes after an H3 job even on the same weights', async () => {
    const f = comfy()
    await postPrompt(BASE, H3, f)
    expect(freeCalls(f)).toBe(0)
    await postPrompt(BASE, H3, f)
    expect(freeCalls(f)).toBe(1)
    const urls = f.mock.calls.map(([u]) => u)
    expect(urls.indexOf(`${BASE}/free`)).toBeLessThan(urls.lastIndexOf(`${BASE}/prompt`))
  })

  it('a browser H3 job then a film job with no model still flushes', async () => {
    const f = comfy()
    await postPrompt(BASE, { ...H3, client_id: 'browser' }, f)
    await postPrompt(BASE, { ...UTILITY, client_id: 'raccoon-film' }, f)
    expect(freeCalls(f)).toBe(1)
  })

  it('a rejected job leaves the state alone', async () => {
    const f = comfy(() => ok({ prompt_id: 'p', node_errors: { '3': {} } }))
    await postPrompt(BASE, H3, f)
    await postPrompt(BASE, UTILITY, f)
    expect(freeCalls(f)).toBe(0)
  })

  it('relays upstream status and body', async () => {
    const f = comfy(() => new Response('bad graph', { status: 400, headers: { 'Content-Type': 'text/plain' } }))
    const res = await postPrompt(BASE, UTILITY, f)
    expect(res.status).toBe(400)
    expect(await res.text()).toBe('bad graph')
    expect(res.headers.get('Content-Type')).toBe('text/plain')
  })

  it('serialises concurrent submits, so the second sees the first (a browser and a film job at once)', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    let prompts = 0
    const f = vi.fn<typeof fetch>(async (url) => {
      if (String(url).endsWith('/prompt') && prompts++ === 0) await gate
      return String(url).endsWith('/prompt') ? ok({ prompt_id: 'p', node_errors: {} }) : new Response('{}')
    })
    const first = postPrompt(BASE, H3, f)
    const second = postPrompt(BASE, H3, f)
    await new Promise((r) => setTimeout(r, 10))
    release()
    await Promise.all([first, second])
    const urls = f.mock.calls.map(([u]) => u)
    expect(urls).toEqual([`${BASE}/prompt`, `${BASE}/free`, `${BASE}/prompt`])
  })

  it('a failed submit does not stall the next one', async () => {
    let n = 0
    const f = vi.fn<typeof fetch>(async () => { if (n++ === 0) throw new Error('down'); return ok({ prompt_id: 'p', node_errors: {} }) })
    await expect(postPrompt(BASE, UTILITY, f)).rejects.toThrow('down')
    expect((await postPrompt(BASE, UTILITY, f)).status).toBe(200)
  })

  it('never blocks the render on a failed flush', async () => {
    const f = vi.fn<typeof fetch>(async (url) => {
      if (String(url).endsWith('/free')) throw new Error('down')
      return ok({ prompt_id: 'p', node_errors: {} })
    })
    await postPrompt(BASE, H3, f)
    const res = await postPrompt(BASE, H3, f)
    expect(res.status).toBe(200)
  })
})
