import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const probe = vi.fn()
vi.mock('@/lib/movies/ffprobe', async (real) => ({ ...(await real<object>()), probeMedia: (u: string) => probe(u) }))
vi.mock('@/lib/settings/settings', () => ({ getSettings: () => ({ comfyuiBaseUrl: 'http://127.0.0.1:8188/' }) }))

const { POST } = await import('./route')
const call = (body: unknown) =>
  POST(new Request('http://x/api/video/probe', { method: 'POST', body: JSON.stringify(body) }) as never)

describe('POST /api/video/probe', () => {
  it('refuses traversal in the filename before anything is spawned', async () => {
    probe.mockClear()
    expect((await call({ filename: '../x.mp4', type: 'input' })).status).toBe(400)
    expect((await call({ filename: 'a.mp4', subfolder: 'v/../..', type: 'output' })).status).toBe(400)
    expect(probe).not.toHaveBeenCalled()
  })
  it("probes ComfyUI's view URL and reports frames", async () => {
    probe.mockResolvedValueOnce({ durationSec: 5.167, videoDurationSec: 5.167, rotation: 0, width: 864, height: 480, hasAudio: false, hasVideo: true })
    const r = await call({ filename: 'a.mp4', subfolder: 'video/x', type: 'output' })
    expect(probe).toHaveBeenLastCalledWith('http://127.0.0.1:8188/view?filename=a.mp4&subfolder=video%2Fx&type=output')
    expect(await r.json()).toEqual({ width: 864, height: 480, durationSec: 5.167, frames: 124, hasAudio: false })
  })
  it('reports a portrait phone clip in DISPLAY orientation, frames off the video stream', async () => {
    probe.mockResolvedValueOnce({ durationSec: 5.2, videoDurationSec: 5.166667, width: 1920, height: 1080, rotation: -90, hasAudio: true, hasVideo: true })
    const r = await (await call({ filename: 'phone.mov', type: 'input' })).json()
    expect([r.width, r.height]).toEqual([1080, 1920])
    expect(r.frames).toBe(124) // not round(5.2 × 24) = 125, which VHS cannot deliver
  })
  it('answers an error for a clip whose length ffprobe cannot read, instead of 0 frames', async () => {
    probe.mockResolvedValueOnce({ durationSec: 0, videoDurationSec: 0, rotation: 0, width: 1280, height: 720, hasAudio: true, hasVideo: true })
    const r = await call({ filename: 'rec.webm', type: 'input' })
    expect(r.status).toBe(400)
    expect((await r.json()).error).toMatch(/length/)
  })
})

// Review 2026-11-28 #3 and #7. With ComfyUI's folders known the clip is read from disk: the probe then needs no
// running ComfyUI (whose /view stalls on Windows once two clips are half-read), and a missing file is known to be
// missing. Only that answers 404 "gone"; every other failure can be tried again.
describe('POST /api/video/probe — from disk when the folders are known', () => {
  let root = ''
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'raccoon-probe-'))
    fs.mkdirSync(path.join(root, 'output', 'video'), { recursive: true })
    fs.writeFileSync(path.join(root, 'output', 'video', 'here.mp4'), 'x')
    process.env.COMFYUI_OUTPUT_DIR = path.join(root, 'output')
  })
  afterAll(() => {
    delete process.env.COMFYUI_OUTPUT_DIR
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('answers 404 "gone" for a clip that is no longer on disk, without spawning anything', async () => {
    probe.mockClear()
    const res = await call({ filename: 'deleted.mp4', subfolder: 'video', type: 'output' })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'gone' })
    expect(probe).not.toHaveBeenCalled()
  })

  it('probes the file itself, not ComfyUI', async () => {
    probe.mockResolvedValueOnce({ durationSec: 5.167, videoDurationSec: 5.167, rotation: 0, width: 864, height: 480, hasAudio: true, hasVideo: true, fps: 24 })
    const r = await call({ filename: 'here.mp4', subfolder: 'video', type: 'output' })
    expect(probe).toHaveBeenLastCalledWith(path.join(root, 'output', 'video', 'here.mp4'))
    expect(await r.json()).toMatchObject({ frames: 124, fps: 24 })
  })

  // Found 2026-11-28 in the wiki sandbox: the app only GUESSES ComfyUI's input folder (beside the output folder), and
  // the guess is wrong wherever the output folder was moved. An upload it cannot find is not gone: ComfyUI has it.
  it('asks ComfyUI about an upload it cannot find on disk, instead of calling it gone', async () => {
    probe.mockResolvedValueOnce({ durationSec: 5.167, videoDurationSec: 5.167, rotation: 0, width: 864, height: 480, hasAudio: true, hasVideo: true, fps: 30 })
    const r = await call({ filename: 'phone.mp4', type: 'input' })
    expect(r.status).toBe(200)
    expect(probe).toHaveBeenLastCalledWith('http://127.0.0.1:8188/view?filename=phone.mp4&subfolder=&type=input')
  })
})
