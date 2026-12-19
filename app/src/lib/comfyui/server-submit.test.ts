import { describe, it, expect, vi, beforeEach } from 'vitest'
import { postPrompt } from './server-submit'

/** The GPU guard (gpu-turn.ts, tested there): here only whether postPrompt goes through it. */
const guard = vi.hoisted(() => ({ refusal: null as string | null, calls: 0 }))
vi.mock('@/lib/ai-writers/gpu-turn', () => ({
  guardedSubmit: (submit: () => Promise<Response>) => {
    guard.calls++
    return guard.refusal ? Promise.resolve(new Response(JSON.stringify({ error: guard.refusal }), { status: 409 })) : submit()
  },
}))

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
const VOICE = graph({
  'a:load': { class_type: 'RaccoonVoxCPMLoader', inputs: { model_dir: 'VoxCPM2' } },
  'a:speak': { class_type: 'RaccoonVoxCPMSpeak', inputs: {} },
})

beforeEach(() => {
  guard.refusal = null
  guard.calls = 0
  delete (globalThis as { __raccoonSubmitState?: unknown }).__raccoonSubmitState
})

describe('postPrompt', () => {
  it('answers the GPU guard refusal without posting to ComfyUI', async () => {
    guard.refusal = 'KoboldCpp (http://127.0.0.1:5001) still holds the GPU: close it, or turn GPU turns off in Settings'
    const f = comfy()
    const res = await postPrompt(BASE, ckpt('modelA.safetensors'), f)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: guard.refusal })
    expect(f).not.toHaveBeenCalled()
  })

  it('skips the post when its caller went away while it waited for the GPU', async () => {
    const f = comfy()
    const ctl = new AbortController()
    ctl.abort()
    const res = await postPrompt(BASE, UTILITY, f, ctl.signal)
    expect(res.ok).toBe(false)
    expect(f).not.toHaveBeenCalled()
  })

  it('goes through the GPU guard on every submit', async () => {
    const f = comfy()
    await postPrompt(BASE, UTILITY, f)
    await postPrompt(BASE, UTILITY, f)
    expect(guard.calls).toBe(2)
  })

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

  it('flushes after a voice job, before anything that is not a voice job', async () => {
    const f = comfy()
    await postPrompt(BASE, VOICE, f)
    await postPrompt(BASE, VOICE, f)
    expect(freeCalls(f)).toBe(0)
    await postPrompt(BASE, ckpt('modelA.safetensors'), f)
    expect(freeCalls(f)).toBe(1)
  })

  it('flushes before a voice job that follows H3', async () => {
    const f = comfy()
    await postPrompt(BASE, H3, f)
    await postPrompt(BASE, VOICE, f)
    expect(freeCalls(f)).toBe(1)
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

  describe('a file ComfyUI lists in a subfolder', () => {
    const rejected = (value: string) => new Response(JSON.stringify({
      error: { type: 'prompt_outputs_failed_validation' },
      node_errors: { '4': { class_type: 'CheckpointLoaderSimple', errors: [
        { type: 'value_not_in_list', extra_info: { input_name: 'ckpt_name', received_value: value } },
      ] } },
    }), { status: 400, headers: { 'Content-Type': 'application/json' } })
    /** ComfyUI listing `names` for the checkpoint loader; it rejects any name not in that list. */
    const listing = (names: string[]) => vi.fn<typeof fetch>(async (url, init) => {
      const u = String(url)
      if (u === `${BASE}/object_info/CheckpointLoaderSimple`) {
        return ok({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [names, {}] } } } })
      }
      if (!u.endsWith('/prompt')) return new Response('{}')
      const sent = JSON.parse(init!.body as string).prompt['4'].inputs.ckpt_name as string
      return names.includes(sent) ? ok({ prompt_id: 'p', node_errors: {} }) : rejected(sent)
    })
    const sentNames = (f: ReturnType<typeof listing>) => f.mock.calls
      .filter(([u]) => String(u).endsWith('/prompt'))
      .map(([, init]) => JSON.parse(init!.body as string).prompt['4'].inputs.ckpt_name)

    it('sends the listed name (Windows backslash) and keeps the warm cache for the next job', async () => {
      const f = listing(['other.safetensors', 'sdxl\\a.safetensors'])
      const res = await postPrompt(BASE, ckpt('a.safetensors'), f)
      expect(res.status).toBe(200)
      expect(sentNames(f)).toEqual(['a.safetensors', 'sdxl\\a.safetensors'])
      await postPrompt(BASE, ckpt('a.safetensors'), f)
      expect(freeCalls(f)).toBe(0)
    })

    it('passes the rejection through when no listed file, or two, have that name', async () => {
      for (const names of [['b.safetensors'], ['x/a.safetensors', 'y/a.safetensors']]) {
        const f = listing(names)
        const res = await postPrompt(BASE, ckpt('a.safetensors'), f)
        expect(res.status).toBe(400)
        expect(sentNames(f)).toEqual(['a.safetensors'])
      }
    })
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
