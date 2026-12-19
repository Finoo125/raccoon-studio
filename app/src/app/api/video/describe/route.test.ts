import { describe, it, expect, vi, afterEach } from 'vitest'
import { POST } from './route'

afterEach(() => vi.unstubAllGlobals())
const req = (body: unknown) => new Request('http://x/api/video/describe', { method: 'POST', body: JSON.stringify(body) }) as never

describe('POST /api/video/describe', () => {
  it('fetches the picture from ComfyUI and asks the chosen model about it', async () => {
    const calls: { url: string; body?: string }[] = []
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      calls.push({ url, body: init?.body })
      if (url.includes('/view?')) return { ok: true, arrayBuffer: async () => new TextEncoder().encode('ABC').buffer }
      return { ok: true, json: async () => ({ message: { content: 'A woman with silver hair.' } }) }
    })
    const res = await POST(req({ filename: 'me.png', role: 'character', model: 'qwen3.5:27b' }))
    expect(await res.json()).toEqual({ text: 'A woman with silver hair.' })
    expect(calls[0].url).toMatch(/\/view\?filename=me\.png&subfolder=&type=input/)
    const chat = JSON.parse(calls[1].body!)
    expect(chat.model).toBe('qwen3.5:27b')
    expect(chat.messages[0].images).toEqual([Buffer.from('ABC').toString('base64')])
  })
  it('reads a subfolder picture from its own folder, and refuses a non-string name', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url)
      if (url.includes('/view?')) return { ok: true, arrayBuffer: async () => new TextEncoder().encode('A').buffer }
      return { ok: true, json: async () => ({ message: { content: 'A thing.' } }) }
    })
    await POST(req({ filename: 'sub/x.png', role: 'prop', model: 'm' }))
    expect(urls[0]).toMatch(/filename=x\.png&subfolder=sub&type=input/)
    expect((await POST(req({ filename: 42, role: 'prop', model: 'm' }))).status).toBe(400)
  })
  it('refuses traversal and a missing model', async () => {
    expect((await POST(req({ filename: '../x.png', role: 'character', model: 'm' }))).status).toBe(400)
    expect((await POST(req({ filename: 'me.png', role: 'character' }))).status).toBe(400)
  })
})

describe('POST /api/video/describe, the built-in describer', () => {
  it('builtin posts the Krea2 graph straight to ComfyUI at the front', async () => {
    const calls: { url: string; body?: string }[] = []
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      calls.push({ url, body: init?.body })
      if (url.endsWith('/prompt')) return { ok: true, json: async () => ({ prompt_id: 'p1', node_errors: {} }) }
      if (url.includes('/history/p1')) return { ok: true, json: async () => ({ p1: { status: { status_str: 'success' }, outputs: { 'desc:out': { text: ['woman, long platinum hair.'] } } } }) }
      return { ok: true, json: async () => ({}) }
    })
    const res = await POST(req({ filename: 'p.png', role: 'body', head: false, model: 'builtin' }))
    expect(await res.json()).toEqual({ text: 'woman, long platinum hair.' })
    const post = calls.find((c) => c.url.endsWith('/prompt'))!
    const body = JSON.parse(post.body!)
    expect(body.front).toBe(true)
    expect(Object.values(body.prompt as Record<string, { class_type: string; inputs: Record<string, unknown> }>).some((n) => n.class_type === 'CLIPLoader' && n.inputs.clip_name === 'qwen3vl_4b_fp8_scaled.safetensors')).toBe(true)
    // Straight to ComfyUI: no flush of the loaded models on the way (the shared submit's /free).
    expect(calls.some((c) => c.url.includes('/free'))).toBe(false)
  })
  it('says so when ComfyUI fails the describer', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/prompt')) return { ok: true, json: async () => ({ prompt_id: 'p2', node_errors: {} }) }
      return { ok: true, json: async () => ({ p2: { status: { status_str: 'error' }, outputs: {} } }) }
    })
    const res = await POST(req({ filename: 'p.png', role: 'body', model: 'builtin' }))
    expect(res.status).toBe(502)
    expect((await res.json()).error).toBe('The built-in describer failed in ComfyUI')
  })
})

describe('POST /api/video/describe, the built-in describer when the browser goes or ComfyUI stalls (Plan 1 review)', () => {
  it('a browser that has gone takes the describer back out: queue delete and interrupt by id', async () => {
    const calls: { url: string; body?: string }[] = []
    const ac = new AbortController()
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      calls.push({ url, body: init?.body })
      if (url.endsWith('/prompt')) return { ok: true, json: async () => ({ prompt_id: 'p3', node_errors: {} }) }
      if (url.includes('/history/p3')) { ac.abort(); return { ok: true, json: async () => ({}) } }
      return { ok: true, json: async () => ({}) }
    })
    const r = new Request('http://x/api/video/describe', { method: 'POST', body: JSON.stringify({ filename: 'p.png', role: 'body', model: 'builtin' }), signal: ac.signal })
    const res = await POST(r as never)
    expect(res.status).toBe(499)
    expect(JSON.parse(calls.find((c) => c.url.endsWith('/queue'))!.body!)).toEqual({ delete: ['p3'] })
    expect(JSON.parse(calls.find((c) => c.url.endsWith('/interrupt'))!.body!)).toEqual({ prompt_id: 'p3' })
  })

  it('a /history read that hangs is given up after its own timeout and asked again', async () => {
    vi.useFakeTimers()
    try {
      let reads = 0
      vi.stubGlobal('fetch', (url: string, init?: { signal?: AbortSignal }) => {
        if (url.endsWith('/prompt')) return Promise.resolve({ ok: true, json: async () => ({ prompt_id: 'p4', node_errors: {} }) })
        if (url.includes('/history/p4')) {
          reads++
          if (reads === 1) return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
          return Promise.resolve({ ok: true, json: async () => ({ p4: { status: { status_str: 'success' }, outputs: { 'desc:out': { text: ['a man.'] } } } }) })
        }
        return Promise.resolve({ ok: true, json: async () => ({}) })
      })
      const pending = POST(req({ filename: 'p.png', role: 'body', model: 'builtin' }))
      await vi.advanceTimersByTimeAsync(11_000)
      const res = await pending
      expect(await res.json()).toEqual({ text: 'a man.' })
      expect(reads).toBe(2)
    } finally { vi.useRealTimers() }
  })
})
