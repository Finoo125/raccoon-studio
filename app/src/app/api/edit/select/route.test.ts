import { describe, it, expect, vi, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/settings/settings', () => ({ getSettings: () => ({ comfyuiBaseUrl: 'http://comfy.test' }) }))

import { POST } from './route'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const post = (b: unknown) => POST(new NextRequest('http://localhost:3000/api/edit/select', {
  method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } }))
const ok = { image: 'qwen-edit-a.png', points: [{ x: 10, y: 20, positive: true }] }
/** ComfyUI with the given checkpoints; /prompt accepts; /history answers with one temp mask. */
const comfy = (ckpts: string[]) => {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url)
    if (url.endsWith('/object_info/CheckpointLoaderSimple')) return Response.json({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [ckpts] } } } })
    if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'p1', node_errors: {} })
    if (url.endsWith('/history/p1')) return Response.json({ p1: { status: { status_str: 'success', completed: true }, outputs: { 's:out': { images: [{ filename: 'm_0001.png', subfolder: '', type: 'temp' }] } } } })
    return new Response('not found', { status: 404 })
  }))
  return calls
}

describe('POST /api/edit/select', () => {
  it('runs SAM 3 and returns the mask as a temp view URL', async () => {
    const calls = comfy(['sam3.1_multiplex_fp16.safetensors'])
    const res = await post(ok)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ url: '/api/comfyui/view?filename=m_0001.png&subfolder=&type=temp' })
    expect(calls.some((u) => u.endsWith('/free'))).toBe(false) // never unloads the edit model
    expect(calls.filter((u) => u.endsWith('/prompt'))).toHaveLength(1)
  })
  it('says which model is missing', async () => {
    comfy(['sdxl.safetensors'])
    const res = await post(ok)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ missing: 'sam3' })
  })
  // A click used to wait behind every queued render (up to 4 versions) and then time out at 90 s.
  it('jumps the queue, so it waits only for the render already running', async () => {
    const bodies: Record<string, unknown>[] = []
    comfy(['sam3.safetensors'])
    const inner = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>
    vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => {
      if (u.endsWith('/prompt')) bodies.push(JSON.parse(String(i?.body)))
      return inner(u, i)
    }))
    expect((await post(ok)).status).toBe(200)
    expect(bodies[0]).toMatchObject({ front: true })
  })
  it('takes its prompt back out of the queue when ComfyUI stays busy', async () => {
    vi.useFakeTimers()
    try {
      const sent: { url: string; body?: string }[] = []
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        sent.push({ url, body: init?.body as string | undefined })
        if (url.endsWith('/object_info/CheckpointLoaderSimple')) return Response.json({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [['sam3.safetensors']] } } } })
        if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'p1', node_errors: {} })
        if (url.endsWith('/history/p1')) return Response.json({})
        if (url.endsWith('/queue')) return Response.json({})
        return new Response('not found', { status: 404 })
      }))
      const pending = post(ok)
      await vi.advanceTimersByTimeAsync(95_000)
      const res = await pending
      expect(res.status).toBe(504)
      expect((await res.json()).error).toMatch(/busy/)
      expect(sent.find((c) => c.url.endsWith('/queue'))?.body).toBe(JSON.stringify({ delete: ['p1'] }))
    } finally {
      vi.useRealTimers()
    }
  })
  it('refuses bad input', async () => {
    comfy(['sam3.safetensors'])
    for (const bad of [
      { ...ok, image: '../x.png' }, { ...ok, image: '/etc/x.png' }, { ...ok, image: 'C:\\x.png' }, { ...ok, image: '' },
      { ...ok, image: '\\x.png' }, { ...ok, image: '\\\\server\\share\\x.png' },
      { ...ok, points: [] }, { ...ok, points: Array.from({ length: 17 }, () => ({ x: 1, y: 1, positive: true })) },
      { ...ok, points: [{ x: Number.NaN, y: 1, positive: true }] }, { ...ok, points: [{ x: -1, y: 1, positive: true }] },
      null,
    ]) expect((await post(bad)).status, JSON.stringify(bad)).toBe(400)
  })
})
