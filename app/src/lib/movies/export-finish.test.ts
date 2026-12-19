import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ComfyUIPrompt } from '@/types/comfyui'

// Real ffmpeg on tiny files; ComfyUI is a stand-in that writes, for each graph, a clip of the frames that graph keeps.
const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'export-finish-'))
const graphs: ComfyUIPrompt[] = []
/** Every file the stand-in wrote: each must be gone afterwards. */
const written: string[] = []
let abortAfter = Infinity
const controller = { abort: () => {} }
vi.mock('@/lib/video/clip-root', () => ({ clipRoot: () => OUT }))
vi.mock('@/lib/video-edit/comfy-video', () => ({
  runComfyVideo: vi.fn(async (graph: ComfyUIPrompt, out: string) => {
    graphs.push(graph)
    written.push(out)
    const take = Object.values(graph).find((n) => n.class_type === 'ImageFromBatch')
    const frames = take ? Number(take.inputs.length) : 30
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=160x96:rate=36:duration=${frames / 36}`, '-frames:v', String(frames), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out])
    if (r.status !== 0) throw new Error(String(r.stderr))
    if (graphs.length >= abortAfter) controller.abort()
  }),
}))

const { finishInComfy } = await import('./export-finish')
const frameCount = (f: string) => Number(String(spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', f]).stdout).trim())
const hasAudio = (f: string) => String(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', f]).stdout).includes('audio')
const leftovers = () => written.filter((f) => fs.existsSync(f))
const enc = { quality: 72, encoder: 'libx264' as const }
const post = { rife: true, upscale: false, sharpen: false, grain: false }

describe.skipIf(!HAS_FFMPEG)('finishing in chunks (part 7)', () => {
  const pass = path.join(OUT, 'video-editing-finish', 'pass.mp4')
  beforeAll(() => {
    fs.mkdirSync(path.dirname(pass), { recursive: true })
    // 10 s at 24 fps with sound: 240 frames.
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x96:rate=24:duration=10', '-f', 'lavfi', '-i', 'sine=f=440:duration=10',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', pass])
    if (r.status !== 0) throw new Error(String(r.stderr))
    process.env.RACCOON_FINISH_CHUNK_SEC = '4' // 96 frames a chunk
  })
  afterEach(() => { graphs.length = 0; abortAfter = Infinity })
  afterAll(() => { delete process.env.RACCOON_FINISH_CHUNK_SEC; fs.rmSync(OUT, { recursive: true, force: true }) })

  it('runs one graph per chunk on its own frames, joins them, and gives them the pass sound', async () => {
    const out = path.join(OUT, 'finished.mp4')
    await finishInComfy(pass, post, out, new AbortController().signal, enc)
    expect(graphs).toHaveLength(3)
    const slice = (g: ComfyUIPrompt) => Object.values(g).find((n) => n.class_type === 'Video Slice')!.inputs
    expect(slice(graphs[1])).toMatchObject({ start_time: 95.5 / 24, duration: 97 / 24 })
    expect(slice(graphs[2])).toMatchObject({ start_time: 191.5 / 24, duration: 0 }) // to the end
    const takes = graphs.map((g) => Object.values(g).find((n) => n.class_type === 'ImageFromBatch')?.inputs.length)
    expect(takes).toEqual([144, 144, undefined])
    expect(frameCount(out)).toBe(144 + 144 + 30)
    expect(hasAudio(out)).toBe(true)
    expect(leftovers()).toEqual([])
  })

  it('the chosen quality sets the size, and ComfyUI neither sharpens nor grains (B-41, B-42)', async () => {
    const size = async (quality: number) => {
      const out = path.join(OUT, `q${quality}.mp4`)
      await finishInComfy(pass, { ...post, sharpen: true, grain: true }, out, new AbortController().signal, { ...enc, quality })
      return fs.statSync(out).size
    }
    expect(await size(10)).toBeLessThan((await size(100)) * 0.7)
    expect(graphs.flatMap((g) => Object.values(g).map((n) => n.class_type)).filter((c) => /grain|sharpen/i.test(c))).toEqual([])
  })

  it('says which part runs (review: a long chunked export showed a frozen bar)', async () => {
    const parts: [number, number][] = []
    await finishInComfy(pass, post, path.join(OUT, 'parts.mp4'), new AbortController().signal, { ...enc, onPart: (i, n) => parts.push([i, n]) })
    expect(parts).toEqual([[1, 3], [2, 3], [3, 3]])
  })

  it('a 30 fps pass (Upscale alone at 30 fps) is sliced at 30 fps (review)', async () => {
    const pass30 = path.join(OUT, 'video-editing-finish', 'pass30.mp4')
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x96:rate=30:duration=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', pass30])
    if (r.status !== 0) throw new Error(String(r.stderr))
    await finishInComfy(pass30, { ...post, rife: false, upscale: true }, path.join(OUT, 'thirty.mp4'), new AbortController().signal, { ...enc, passFps: 30 })
    const slice = (g: ComfyUIPrompt) => Object.values(g).find((n) => n.class_type === 'Video Slice')!.inputs
    expect(graphs).toHaveLength(3) // 300 frames in chunks of 4 s × 30
    expect(slice(graphs[1])).toMatchObject({ start_time: 119.5 / 30 })
  })

  it('a pass under one chunk keeps the one-graph finish (no slice)', async () => {
    process.env.RACCOON_FINISH_CHUNK_SEC = '20'
    await finishInComfy(pass, post, path.join(OUT, 'one.mp4'), new AbortController().signal, enc)
    process.env.RACCOON_FINISH_CHUNK_SEC = '4'
    expect(graphs).toHaveLength(1)
    expect(Object.values(graphs[0]).some((n) => n.class_type === 'Video Slice')).toBe(false)
  })

  it('a cancel between chunks stops, leaves no chunk files and no result', async () => {
    const ac = new AbortController()
    controller.abort = () => ac.abort()
    abortAfter = 1
    const out = path.join(OUT, 'cancelled.mp4')
    await expect(finishInComfy(pass, post, out, ac.signal, enc)).rejects.toThrow(/cancelled/)
    expect(graphs).toHaveLength(1)
    expect(fs.existsSync(out)).toBe(false)
    expect(leftovers()).toEqual([])
  })
})
