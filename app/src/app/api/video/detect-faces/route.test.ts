import { describe, it, expect, vi, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/settings/settings', () => ({ getSettings: () => ({ comfyuiBaseUrl: 'http://comfy.test' }) }))

import { POST } from './route'

afterEach(() => vi.unstubAllGlobals())

const post = (b: unknown) => POST(new NextRequest('http://localhost:3000/api/video/detect-faces', {
  method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } }))

describe('POST /api/video/detect-faces', () => {
  it('posts the check straight to ComfyUI at the front, never through /free', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) })
      return Response.json({ prompt_id: 'p1', node_errors: {} })
    }))
    const res = await post({ image: 'me.png', namePrefix: 'edit_face' })
    expect(await res.json()).toEqual({ prompt_id: 'p1' })
    expect(calls.map((c) => c.url)).toEqual(['http://comfy.test/prompt'])
    expect(calls[0].body.front).toBe(true)
    expect(JSON.stringify(calls[0].body.prompt)).toContain('me.png')
  })

  it('refuses a path out of input/', async () => {
    expect((await post({ image: '../secret.png', namePrefix: 'x' })).status).toBe(400)
  })
})
