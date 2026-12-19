import { describe, it, expect, vi, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/settings/settings', () => ({ getSettings: () => ({ comfyuiBaseUrl: 'http://comfy.test' }) }))
vi.mock('@/lib/video/mask-share', () => ({ maskShares: vi.fn(async () => [0.1, 0.2, 0]) }))

import { POST } from './route'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const post = (b: unknown, signal?: AbortSignal) => POST(new NextRequest('http://localhost:3000/api/edit-video/follow', {
  method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' }, signal }))
const key = (frame: number) => ({ frame, image: `edit-frame-${frame}.png`, mask: `edit-mask-${frame}.png` })
const ok = { clip: 'walk.mp4', width: 608, height: 1056, frames: 124, keys: [key(0)], follow: true, signature: 'sig' }

/** ComfyUI with the given checkpoints; /prompt accepts; /history answers with the two saved clips under `gifs`. */
const comfy = (ckpts: string[]) => {
  const bodies: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/object_info/CheckpointLoaderSimple')) return Response.json({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [ckpts] } } } })
    if (url.endsWith('/prompt')) { bodies.push(JSON.parse(String(init?.body))); return Response.json({ prompt_id: 'p1', node_errors: {} }) }
    if (url.endsWith('/history/p1')) {
      return Response.json({ p1: { status: { status_str: 'success', completed: true }, outputs: {
        'f:lossless': { gifs: [{ filename: 'abc_00001.mkv', subfolder: 'edit-video-marks', type: 'output' }] },
        'f:overlay': { gifs: [{ filename: 'abc-overlay_00001.mp4', subfolder: 'edit-video-marks', type: 'output' }] },
      } } })
    }
    return new Response('not found', { status: 404 })
  }))
  return bodies
}

describe('POST /api/edit-video/follow', () => {
  it('follows the mark and answers the track, its overlay and the share per frame', async () => {
    const bodies = comfy(['sam3.1_multiplex_fp16.safetensors'])
    const res = await post(ok)
    expect(res.status).toBe(200)
    const { track } = await res.json()
    expect(track.file).toBe('edit-video-marks/abc_00001.mkv [output]')
    expect(track.overlay).toMatch(/^\/api\/video\/file\?/)
    expect(track.overlay).toContain('abc-overlay_00001.mp4')
    expect(track.shares).toEqual([0.1, 0.2, 0])
    expect(track.signature).toBe('sig')
    expect(bodies[0]).toMatchObject({ front: true, client_id: 'raccoon-follow' })
  })

  it('refuses a file name that climbs out, and more keys than the limit', async () => {
    comfy(['sam3.safetensors'])
    expect((await post({ ...ok, keys: [{ ...key(0), mask: '../x.png' }] })).status).toBe(400)
    expect((await post({ ...ok, clip: 'C:/x.mp4' })).status).toBe(400)
    expect((await post({ ...ok, keys: Array.from({ length: 9 }, (_, i) => key(i)) })).status).toBe(400)
  })

  it('says SAM 3 is missing when Follow it is on, and needs none when it is off', async () => {
    comfy(['sdxl.safetensors'])
    const res = await post(ok)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ missing: 'sam3' })
    expect((await post({ ...ok, follow: false })).status).toBe(200)
  })

  it('refuses a key past the last frame', async () => {
    comfy(['sam3.safetensors'])
    expect((await post({ ...ok, keys: [key(124)] })).status).toBe(400)
    expect((await post({ ...ok, keys: [key(123)] })).status).toBe(200)
  })
})

/** ComfyUI where the follow never finishes; `running` = it is the prompt ComfyUI is running. Records every POST. */
const stuck = (running: boolean, onPrompt?: () => void) => {
  const posts: { url: string; body: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/object_info/CheckpointLoaderSimple')) return Response.json({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [['sam3.safetensors']] } } } })
    if (init?.method === 'POST') posts.push({ url, body: JSON.parse(String(init.body)) })
    if (url.endsWith('/prompt')) { onPrompt?.(); return Response.json({ prompt_id: 'p1', node_errors: {} }) }
    if (url.endsWith('/history/p1')) return Response.json({})
    if (url.endsWith('/queue') && init?.method !== 'POST') return Response.json({ queue_running: running ? [[1, 'p1']] : [[1, 'other']], queue_pending: [] })
    return Response.json({})
  }))
  return posts
}
const takenBack = (posts: { url: string; body: unknown }[]) => {
  expect(posts).toContainEqual({ url: 'http://comfy.test/queue', body: { delete: ['p1'] } })
  expect(posts).toContainEqual({ url: 'http://comfy.test/interrupt', body: { prompt_id: 'p1' } })
}

// Review 2026-11-29, deferred minor: a running follow was never interrupted, a slow follow was blamed on "a long
// render", and a follow nobody waits for any more ran to the end.
describe('POST /api/edit-video/follow, taking a follow back', () => {
  it('past its time, a running follow is interrupted by its id and named as the slow one', async () => {
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 11 * 60_000))
    const posts = stuck(true)
    const res = await post(ok)
    expect(res.status).toBe(504)
    expect((await res.json()).error).toMatch(/took too long/)
    takenBack(posts)
  })

  it('past its time, a follow still waiting says ComfyUI is busy', async () => {
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 11 * 60_000))
    stuck(false)
    expect((await (await post(ok)).json()).error).toMatch(/busy with a long render/)
  })

  it('stops the follow once the browser has gone', async () => {
    const browser = new AbortController()
    const posts = stuck(true, () => browser.abort())
    expect((await post(ok, browser.signal)).status).toBe(499)
    takenBack(posts)
  })
})
