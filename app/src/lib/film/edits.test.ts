import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const probes = new Map<string, { frames: number; width?: number; height?: number; hasAudio?: boolean }>()
vi.mock('@/lib/video/probe-source', () => ({
  probeEditSource: vi.fn(async (file: string) => {
    const p = probes.get(path.basename(file))
    return p ? { width: 608, height: 1056, durationSec: p.frames / 24, hasAudio: true, ...p } : { error: 'That file has no video stream' }
  }),
}))
vi.mock('@/lib/movies/run-ffmpeg', () => ({ runFfmpeg: vi.fn(async () => undefined) }))
vi.mock('./installed', () => ({ prismCompactNow: vi.fn(async () => false), COMFY_READ_TIMEOUT_MS: 10_000 }))

import {
  filmEditRequest, editRunParams, windowPad, windowFrames, windowSourceArgs, buildWindow, runProblem, WINDOWS_DIR,
  type FilmEditRequest, type FilmEditFollowUp,
} from './edits'
import { runFfmpeg } from '@/lib/movies/run-ffmpeg'
import type { VideoGenerationParams } from '@/types/video-workflow'

const REQ: FilmEditRequest = { sources: ['film/a/t1.mp4', 'film/b/t2.mp4'], task: 'relight', words: 'Golden hour light', seed: 5 }

describe('filmEditRequest', () => {
  it('takes a run, trims the words and picks a seed when none is sent', () => {
    expect(filmEditRequest({ sources: REQ.sources, task: 'relight', words: '  Golden hour light ', seed: 5 })).toEqual(REQ)
    // Takes by their gallery path, as Continue sends them.
    expect(filmEditRequest({ ...REQ, sources: ['video/MinimaxH3/2026-12-08/H3 take_00001.mp4'] })).toMatchObject({ sources: ['video/MinimaxH3/2026-12-08/H3 take_00001.mp4'] })
    const r = filmEditRequest({ sources: ['film/a/t1.mp4'], task: 'restyle', words: 'anime' })
    expect('seed' in r && Number.isInteger(r.seed)).toBe(true)
  })

  it('refuses what it does not know, and clips outside film/', () => {
    expect(filmEditRequest({ ...REQ, extra: 1 })).toEqual({ error: 'Unknown field: extra' })
    for (const sources of [[], ['../x.mp4'], ['film/../x.mp4'], ['C:/x.mp4'], ['film/x.png'], Array(13).fill('film/a.mp4'), 'film/a.mp4']) {
      expect(filmEditRequest({ ...REQ, sources }), JSON.stringify(sources)).toMatchObject({ error: expect.stringMatching(/^Invalid sources/) })
    }
    expect(filmEditRequest(null)).toEqual({ error: 'The request must be a JSON object' })
    expect(filmEditRequest({ ...REQ, seed: -1 })).toEqual({ error: 'Invalid seed' })
  })

  it('takes only the tasks over a whole clip with no frame of their own', () => {
    for (const task of ['follow-frame', 'new-sound', 'swap-face', 'cut', 'upscale', 'nope']) {
      expect(filmEditRequest({ ...REQ, task }), task).toMatchObject({ error: expect.stringMatching(/^Invalid task/) })
    }
    expect(filmEditRequest({ ...REQ, task: 'swap-person' })).toMatchObject({ task: 'swap-person' })
  })

  it('a picture only for a task that takes one; a carry is a clip and its source', () => {
    expect(filmEditRequest({ ...REQ, picture: 'film/p.png' })).toEqual({ error: 'Relight takes no picture' })
    expect(filmEditRequest({ ...REQ, task: 'outfit', picture: 'film/p.png' })).toMatchObject({ picture: 'film/p.png' })
    expect(filmEditRequest({ ...REQ, task: 'outfit', picture: 'C:/p.png' })).toEqual({ error: 'Invalid picture' })
    expect(filmEditRequest({ ...REQ, carry: { clip: 'film/j/w1.mp4', source: 'film/a/t0.mp4' } })).toMatchObject({ carry: { clip: 'film/j/w1.mp4' } })
    for (const carry of [{ clip: 'film/j/w1.mp4' }, { clip: 'film/j/w1.mp4', source: '../t.mp4' }, { clip: 'x', source: 'y', z: 1 }]) {
      expect(filmEditRequest({ ...REQ, carry })).toEqual({ error: 'Invalid carry: { clip, source }' })
    }
  })
})

describe('editRunParams', () => {
  const asParams = (v: ReturnType<typeof editRunParams>) => {
    if ('error' in v) throw new Error(v.error)
    return v
  }

  it('is a film draft of the task, at the form’s last checkpoint and memory mode only', () => {
    const p = asParams(editRunParams({ ...REQ, task: 'swap-person', words: 'woman, red hair', picture: 'film/p.png' },
      { h3Checkpoint: 'eros', vramMode: 'low', turbo: 'fast', rife: true }))
    expect(p).toMatchObject({
      mode: 'edit', prompt: 'woman, red hair', seed: 5, editVideoTask: 'swap-person', editKind: 'person',
      editPictures: ['film/p.png'], editPictureRoles: ['character'], h3Checkpoint: 'eros', vramMode: 'low', filmGrain: false, rife: false,
    })
    expect(p.turbo).not.toBe('fast')
  })

  it("says what the task still needs, in Edit Video's words", () => {
    expect(editRunParams({ ...REQ, task: 'swap-person', words: 'woman' })).toEqual({ error: 'Swap person needs a picture of the person.' })
    expect(editRunParams({ ...REQ, task: 'swap-person', words: '', picture: 'film/p.png' })).toEqual({ error: 'Describe the person first.' })
    expect(editRunParams({ ...REQ, task: 'relight', words: '' })).toEqual({ error: 'Say what to change first.' })
    expect(editRunParams({ ...REQ, task: 'outfit', words: '', picture: 'film/o.png' })).toMatchObject({ editPictureRoles: ['outfit'] })
  })
})

describe('a window’s source', () => {
  it('lands on the grid with the head and the clip', () => {
    for (let n = 5; n < 500; n++) expect((n + windowPad(n) - 5) % 17, String(n)).toBe(0)
    expect(windowFrames({ frames: 120 })).toBe(124)
    expect(windowFrames({ frames: 120, before: { file: 'b', frames: 200, sound: true } })).toBe(175)
    expect(windowFrames({ frames: 175 })).toBe(175)
  })

  it('the clip before’s last 39 frames, the clip, its last frame to the grid, at its size', () => {
    const args = windowSourceArgs({ before: { file: 'B.mp4', frames: 120, sound: true }, file: 'S.mp4', frames: 120, width: 608, height: 1056, sound: true, out: 'O.mp4' })
    const filter = args[args.indexOf('-filter_complex') + 1]
    expect(args.slice(0, 5)).toEqual(['-y', '-i', 'B.mp4', '-i', 'S.mp4'])
    expect(filter).toContain('[0:v]fps=24,scale=608:1056,setsar=1,trim=start_frame=81:end_frame=120')
    expect(filter).toContain('[h][s]concat=n=2:v=1:a=0,tpad=stop_mode=clone')
    expect(filter).toContain(`atrim=start=${81 / 24}:end=5`)
    expect(args.slice(args.indexOf('-frames:v'), args.indexOf('-frames:v') + 4)).toEqual(['-frames:v', '175', '-t', String(175 / 24)])
    expect(args).toContain('[a]')
    expect(args.at(-1)).toBe('O.mp4')
  })

  it('a silent clip before gives silence under the head: the clip keeps its own sound', () => {
    const args = windowSourceArgs({ before: { file: 'B.mp4', frames: 120, sound: false }, file: 'S.mp4', frames: 120, width: 608, height: 1056, sound: true, out: 'O.mp4' })
    const filter = args[args.indexOf('-filter_complex') + 1]
    expect(filter).toContain(`anullsrc=r=48000:cl=stereo,atrim=duration=${39 / 24}[ha]`)
    expect(filter).not.toContain('[0:a]')
    expect(args).toContain('[a]')
  })

  it('a first window is its clip padded; a silent clip gets no sound', () => {
    const args = windowSourceArgs({ file: 'S.mp4', frames: 120, width: 608, height: 1056, sound: false, out: 'O.mp4' })
    const filter = args[args.indexOf('-filter_complex') + 1]
    expect(args.filter((a) => a === '-i')).toHaveLength(1)
    expect(filter).toBe('[0:v]fps=24,scale=608:1056,setsar=1,setpts=PTS-STARTPTS[s];[s]tpad=stop_mode=clone:stop=124[v]')
    expect(args).toContain('-an')
    expect(args).not.toContain('[a]')
  })
})

describe('on disk', () => {
  let out: string
  const put = (file: string, frames: number, more: { hasAudio?: boolean } = {}) => {
    fs.mkdirSync(path.join(out, path.dirname(file)), { recursive: true })
    fs.writeFileSync(path.join(out, file), 'x')
    probes.set(path.basename(file), { frames, ...more })
  }
  beforeEach(() => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), 'film-edits-'))
    process.env.COMFYUI_OUTPUT_DIR = out
    probes.clear()
    vi.mocked(runFfmpeg).mockClear()
  })
  afterEach(() => {
    delete process.env.COMFYUI_OUTPUT_DIR
    fs.rmSync(out, { recursive: true, force: true })
  })

  it('runProblem: every clip on disk and up to 15.5 s; a carry with 39 frames to give', async () => {
    put('film/a/t1.mp4', 120)
    expect(await runProblem(REQ)).toBe("Not in ComfyUI's output folder: film/b/t2.mp4")
    put('film/b/t2.mp4', 400)
    expect(await runProblem(REQ)).toBe('film/b/t2.mp4 is 16.7 s; an edit takes clips of up to 15 s')
    put('film/b/t2.mp4', 372)
    expect(await runProblem(REQ)).toBeNull()
    put('film/j/w0.mp4', 30)
    put('film/a/t0.mp4', 30)
    expect(await runProblem({ ...REQ, carry: { clip: 'film/j/w0.mp4', source: 'film/a/t0.mp4' } })).toBe('film/a/t0.mp4 is shorter than the 39 frames the next window carries (1.6 s)')
    // A clip a later window starts from: refused before anything renders; the last one may be short.
    expect(await runProblem({ ...REQ, sources: ['film/a/t0.mp4', 'film/b/t2.mp4'] })).toBe('film/a/t0.mp4 is shorter than the 39 frames the next window carries (1.6 s)')
    expect(await runProblem({ ...REQ, sources: ['film/b/t2.mp4', 'film/a/t0.mp4'] })).toBeNull()
    delete process.env.COMFYUI_OUTPUT_DIR
    expect(await runProblem(REQ)).toMatch(/does not know ComfyUI's output folder/)
  })

  const run = (over: Partial<FilmEditFollowUp> = {}): FilmEditFollowUp => ({
    task: 'edit', params: editRunParams(REQ) as VideoGenerationParams, sources: REQ.sources, at: 0, ...over,
  })
  type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>
  const loads = (g: Graph) => Object.values(g).filter((n) => n.class_type === 'VHS_LoadVideo').map((n) => n.inputs)

  it('window 1: its clip padded in the job’s hidden folder, every frame kept, window 2 next', async () => {
    put('film/a/t1.mp4', 120)
    const w = await buildWindow('job1', run(), 'http://c')
    if ('error' in w) throw new Error(w.error)
    const args = vi.mocked(runFfmpeg).mock.calls[0][0]
    expect(args.at(-1)).toBe(path.join(out, 'film', 'job1', WINDOWS_DIR, 'w1.mp4'))
    expect(fs.existsSync(path.join(out, 'film', 'job1', WINDOWS_DIR))).toBe(true)
    expect(loads(w.graph as Graph)[0]).toMatchObject({ video: `film/job1/${WINDOWS_DIR}/w1.mp4 [output]`, frame_load_cap: 124 })
    expect(Object.values(w.graph as Graph).some((n) => n.class_type === 'RaccoonH3MaskedPrefix')).toBe(false)
    expect(w.next).toEqual({ task: 'edit', params: run().params, sources: REQ.sources, at: 1 })
  })

  it('window 2: the clip before’s tail, the carry frozen at its head, nothing after it', async () => {
    put('film/a/t1.mp4', 120)
    put('film/b/t2.mp4', 120)
    put('film/job1/a.mp4', 120)
    const w = await buildWindow('job1', run({ at: 1, carry: { clip: 'film/job1/a.mp4', source: 'film/a/t1.mp4' } }), 'http://c')
    if ('error' in w) throw new Error(w.error)
    const args = vi.mocked(runFfmpeg).mock.calls[0][0]
    expect(args.slice(1, 5)).toEqual(['-i', path.join(out, 'film', 'a', 't1.mp4'), '-i', path.join(out, 'film', 'b', 't2.mp4')])
    const [source, carry] = loads(w.graph as Graph)
    expect(source).toMatchObject({ video: `film/job1/${WINDOWS_DIR}/w2.mp4 [output]`, frame_load_cap: 175 })
    expect(carry).toMatchObject({ video: 'film/job1/a.mp4 [output]' })
    expect(w.next).toBeUndefined()
  })

  it('says why a window cannot start: a clip gone, ffmpeg failing', async () => {
    expect(await buildWindow('job1', run(), 'http://c')).toEqual({ error: "film/a/t1.mp4 is not in ComfyUI's output folder" })
    put('film/a/t1.mp4', 120)
    put('film/b/t2.mp4', 120)
    expect(await buildWindow('job1', run({ at: 1, carry: { clip: 'film/job1/gone.mp4', source: 'film/a/t1.mp4' } }), 'http://c'))
      .toEqual({ error: "The clip carried into window 2 is not in ComfyUI's output folder" })
    vi.mocked(runFfmpeg).mockRejectedValueOnce(new Error('Invalid data found'))
    expect(await buildWindow('job1', run(), 'http://c')).toEqual({ error: "Could not make window 1's clip: Invalid data found" })
  })
})
