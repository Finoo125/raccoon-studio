import { afterAll, describe, expect, test, vi } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { DeriveSpec } from './derive-spec'
import type { ComfyUIPrompt } from '@/types/comfyui'

// ComfyUI stand-in for Smooth: for each graph, a clip of the frames it keeps (ImageFromBatch), else 50.
const rifeGraphs: ComfyUIPrompt[] = []
/** Every file the stand-in wrote: each must be gone once the chunks are joined. */
const written: string[] = []
vi.mock('./comfy-video', () => ({
  runComfyVideo: vi.fn(async (graph: ComfyUIPrompt, out: string) => {
    rifeGraphs.push(graph)
    written.push(out)
    const take = Object.values(graph).find((n) => n.class_type === 'ImageFromBatch')
    const frames = take ? Number(take.inputs.length) : 50
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=160x96:rate=48:duration=${frames / 48}`, '-frames:v', String(frames), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out])
    if (r.status !== 0) throw new Error(String(r.stderr))
  }),
}))
import { atempoChain, deriveFile, ensureDerived, readyDerived, runDerive, smoothChunkFrames, soundArgs, soundGraph, sweepDerived } from './derive'
import { clipNeeds, specKey } from './derive-spec'
import crypto from 'crypto'
import { CURVE_PRESETS } from './timing'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'derive-'))
const source = (dir: string) => { const f = path.join(dir, 'src.mp4'); fs.writeFileSync(f, 'x'); return f }

const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0
describe.skipIf(!HAS_FFMPEG)('Smooth slow motion in chunks (part 7)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'derive-chunks-'))
  afterAll(() => { delete process.env.RACCOON_SMOOTH_CHUNK_FRAMES; fs.rmSync(dir, { recursive: true, force: true }) })

  test('rife runs the window in chunks of its own frames and joins them', async () => {
    const src = path.join(dir, 'src.mp4')
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x96:rate=24:duration=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', src])
    expect(r.status, String(r.stderr)).toBe(0)
    process.env.RACCOON_SMOOTH_CHUNK_FRAMES = '96'
    const out = path.join(dir, 'dense.mp4')
    await runDerive({ kind: 'dense', how: 'rife', fps: 48, input: { path: src } }, src, out)
    const load = (g: ComfyUIPrompt) => Object.values(g).find((n) => n.class_type === 'VHS_LoadVideoPath')!.inputs
    expect(rifeGraphs.map((g) => [load(g).skip_first_frames, load(g).frame_load_cap])).toEqual([[0, 97], [96, 97], [192, 48]])
    expect(rifeGraphs.map((g) => Object.values(g).find((n) => n.class_type === 'ImageFromBatch')?.inputs.length)).toEqual([192, 192, undefined])
    const frames = Number(String(spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', out]).stdout).trim())
    expect(frames).toBe(192 + 192 + 50)
    expect(written.filter((f) => fs.existsSync(f))).toEqual([])
  })
})

describe.skipIf(!HAS_FFMPEG)('Play backwards in pieces (memory bound)', () => {
  afterAll(() => { delete process.env.RACCOON_REVERSE_PIECE_SEC })

  test('a trim reversed in 1 s pieces is every frame of it, last first', async () => {
    const dir = tmp()
    const src = path.join(dir, 'ramp.mp4')
    // Frame n is grey level 6n: one byte a frame on the way out reads the order back.
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "nullsrc=s=32x32:r=12:d=3,geq=lum='6*N':cb=128:cr=128", '-c:v', 'libx264', '-crf', '0', '-pix_fmt', 'yuv420p', src])
    expect(r.status, String(r.stderr)).toBe(0)
    process.env.RACCOON_REVERSE_PIECE_SEC = '1'
    const out = path.join(dir, 'rev.mp4')
    await runDerive({ kind: 'reverse', inSec: 0.5, outSec: 2.5, input: { path: src } }, src, out)
    const grey = (f: string) => [...(spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 20 }).stdout as Buffer)]
    const want = grey(src).slice(6, 30).reverse()
    const got = grey(out)
    expect(got).toHaveLength(24)
    // Each frame is the source frame it should be: the made copy is a level or two off, a neighbour ~7.
    got.forEach((v, i) => expect(Math.abs(v - want[i]), `frame ${i}`).toBeLessThan(3.5))
  })
})

describe('made files are made two at a time', () => {
  test('ensureDerived never runs more than two at once, and every one is made', async () => {
    const dir = tmp()
    let now = 0
    let most = 0
    const run = async (_s: DeriveSpec, _i: string, out: string) => {
      most = Math.max(most, ++now)
      await new Promise((r) => setTimeout(r, 10))
      now--
      fs.writeFileSync(out, 'made')
    }
    const specs: DeriveSpec[] = Array.from({ length: 6 }, (_, i) => ({ kind: 'reverse', inSec: i, outSec: i + 1, input: { path: source(dir) } }))
    const files = await Promise.all(specs.map((sp) => ensureDerived(sp, run, dir)))
    expect(most).toBe(2)
    expect(files.every((f) => fs.readFileSync(f, 'utf8') === 'made')).toBe(true)
  })
})

describe('the made-files folder is kept tidy (part 6)', () => {
  const DAY = 24 * 3600_000
  const aged = (file: string, days: number, now: number) => fs.utimesSync(file, (now - days * DAY) / 1000, (now - days * DAY) / 1000)

  test('sweepDerived removes files unused for 30 days, then the oldest until the folder is under the limit', () => {
    const dir = tmp()
    const now = Date.now()
    const file = (name: string, days: number) => { const f = path.join(dir, name); fs.writeFileSync(f, '0123456789'); aged(f, days, now); return f }
    const old = file('old.mp4', 40)
    const b = file('b.mp4', 5)
    const c = file('c.wav', 1)
    const d = file('d.mp4', 0)
    const part = file('e.part.mp4', 0) // being made: never touched
    sweepDerived(dir, now, 25, 30)
    expect([old, b, c, d, part].map((f) => fs.existsSync(f))).toEqual([false, false, true, true, true])
  })

  test('a half-made file left by a crash goes after a day; one being made stays (minors round, review #16)', () => {
    const dir = tmp()
    const now = Date.now()
    const file = (name: string, days: number) => { const f = path.join(dir, name); fs.writeFileSync(f, 'x'); aged(f, days, now); return f }
    const orphan = file('a.part.mp4', 2)
    const making = file('b.part.wav', 0.1)
    sweepDerived(dir, now)
    expect([orphan, making].map((f) => fs.existsSync(f))).toEqual([false, true])
  })

  test('a made file that is used has its time refreshed', () => {
    const dir = tmp()
    const spec: DeriveSpec = { kind: 'reverse', inSec: 0, outSec: 1, input: { path: source(dir) } }
    const file = deriveFile(spec, dir)
    fs.writeFileSync(file, 'made')
    const now = Date.now()
    aged(file, 10, now)
    expect(Object.keys(readyDerived([spec], dir))).toHaveLength(1)
    expect(now - fs.statSync(file).mtimeMs).toBeLessThan(DAY)
  })
})

describe('made files', () => {
  test('atempo factors stay inside 0.5..2', () => {
    expect(atempoChain(0.25)).toBe('atempo=0.5,atempo=0.5')
    expect(atempoChain(3)).toBe('atempo=2,atempo=1.5')
    expect(atempoChain(0.1)).toBe('atempo=0.5,atempo=0.5,atempo=0.5,atempo=0.8')
    expect(atempoChain(1)).toBe('')
  })

  test('soundArgs pads every segment to its exact length, 10 ms longer where the next one crossfades in', () => {
    const spec: DeriveSpec = {
      kind: 'sound', path: '/o/a.mp4', inSec: 0, outSec: 4, reverse: false, keepPitch: true, fps: 24,
      segments: [{ frames: 48, u0: 0, rate: 1 }, { frames: 24, u0: 2, rate: 0 }, { frames: 24, u0: 2, rate: 2 }],
    }
    const g = soundGraph(spec)
    // A part that is not the last runs 480 samples (10 ms) on, under the next one's crossfade; 0.1 s more media after
    // it, as atempo's run-out. A rate of 1 needs no atempo.
    expect(g).toContain('[m0]atrim=start=0:end=2.1,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,atrim=start_sample=0,asetpts=PTS-STARTPTS,apad,atrim=end_sample=96480[p0]')
    expect(g).toContain('anullsrc=r=48000:cl=stereo,atrim=end_sample=48480[p1]')
    // 0.1 s of run-up media before it; atempo swallows ~768 samples of its input's start (Results #33), the rest is cut.
    expect(g).toContain('[m2]atrim=start=1.9:end=4.1,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,atempo=2,atrim=start_sample=2016,asetpts=PTS-STARTPTS,apad,atrim=end_sample=48000[p2]')
    // Results #33: concat clicked at every join (a jump, 242x the tone's own level); a 10 ms crossfade keeps the length.
    expect(g).not.toContain('concat')
    expect(g).toContain('[p0][p1]acrossfade=ns=480:c1=qsin:c2=qsin[j1];[j1][p2]acrossfade=ns=480:c1=qsin:c2=qsin[out]')
    // asetrate keeps time exactly: the whole run-up is cut.
    expect(soundGraph({ ...spec, keepPitch: false })).toContain('asetrate=96000,aresample=48000,atrim=start_sample=2400,')
  })

  test('a curve with the pitch kept: one atempo per segment with its run-up cut, never a tempo command', () => {
    const spec: DeriveSpec = {
      kind: 'sound', path: '/o/a.mp4', inSec: 1, outSec: 4, reverse: false, keepPitch: true, fps: 24,
      segments: [{ frames: 6, u0: 0, rate: 1 }, { frames: 6, u0: 0.25, rate: 0.5 }, { frames: 6, u0: 0.375, rate: 0.25 }],
    }
    const g = soundGraph(spec)
    // Each `tempo` command makes atempo drop ~40 ms (measured: the same tempo sent 15 times put a sound 0.6 s early).
    expect(g).not.toContain('asendcmd')
    expect(g).toContain('channel_layouts=stereo,atrim=start_sample=4800,') // rate 1: the whole 0.1 s run-up, exact
    expect(g).toContain('atempo=0.5,atrim=start_sample=8064,') // (0.1 - 768/48000) / 0.5
    expect(g).toContain('atempo=0.5,atempo=0.5,atrim=start_sample=14592,') // two stages: 768 + 768 x 0.5 swallowed
  })

  test('a one-part sound has nothing to join; at the file start atempo gets silence as its run-up', () => {
    const spec: DeriveSpec = { kind: 'sound', path: '/o/a.mp4', inSec: 0, outSec: 2, reverse: false, keepPitch: true, fps: 24, segments: [{ frames: 24, u0: 0, rate: 2 }] }
    const g = soundGraph(spec)
    expect(g).toMatch(/atrim=end_sample=48000\[p0\];\[p0\]anull\[out\]$/)
    // No media before the trim: 0.1 s of silence, so the swallowed start is silence and the cut is the same as mid-file.
    expect(g).toContain('channel_layouts=stereo,adelay=delays=4800S:all=1,atempo=2,atrim=start_sample=2016,')
    // asetrate keeps time: nothing to swallow, nothing added.
    expect(soundGraph({ ...spec, keepPitch: false })).toContain('channel_layouts=stereo,asetrate=96000,aresample=48000,atrim=start_sample=0,')
  })

  test('a reversed sound turns the trim around before its segments', () => {
    const spec: DeriveSpec = { kind: 'sound', path: '/o/a.mp4', inSec: 1, outSec: 3, reverse: true, keepPitch: true, fps: 24, segments: [{ frames: 48, u0: 0, rate: 1 }] }
    // Its run-out is the media before the trim's start (it plays last); no run-up past the trim's end.
    expect(soundGraph(spec)).toContain('atrim=start=0.9:end=3,asetpts=PTS-STARTPTS,areverse')
  })

  test('a changed source gets a new file', () => {
    const dir = tmp()
    const spec: DeriveSpec = { kind: 'stabilise', input: { path: source(dir) } }
    const before = deriveFile(spec, dir)
    fs.utimesSync((spec.input as { path: string }).path, new Date(), new Date(Date.now() + 60_000))
    expect(deriveFile(spec, dir)).not.toBe(before)
    expect(before.endsWith('.mp4')).toBe(true)
  })

  test('a made sound from before the click fix is never reused (its name carries the sound version); pictures keep theirs', () => {
    const dir = tmp()
    const src = source(dir)
    const mtime = fs.statSync(src).mtimeMs
    const oldName = (spec: DeriveSpec, ext: string) => path.join(dir, `${crypto.createHash('sha1').update(`${specKey(spec)}|${mtime}`).digest('hex')}.${ext}`)
    const sound: DeriveSpec = { kind: 'sound', path: src, inSec: 0, outSec: 2, reverse: false, keepPitch: true, fps: 24, segments: [{ frames: 24, u0: 0, rate: 2 }] }
    expect(deriveFile(sound, dir)).not.toBe(oldName(sound, 'wav'))
    const picture: DeriveSpec = { kind: 'stabilise', input: { path: src } }
    expect(deriveFile(picture, dir)).toBe(oldName(picture, 'mp4'))
  })

  test('one job for two requests', async () => {
    const dir = tmp()
    const spec: DeriveSpec = { kind: 'stabilise', input: { path: source(dir) } }
    let runs = 0
    const run = async (_s: DeriveSpec, _in: string, out: string) => { runs++; await new Promise((r) => setTimeout(r, 20)); fs.writeFileSync(out, 'made') }
    const [a, b] = await Promise.all([ensureDerived(spec, run, dir), ensureDerived(spec, run, dir)])
    expect(a).toBe(b)
    expect(runs).toBe(1)
    expect(fs.readFileSync(a, 'utf8')).toBe('made')
  })

  test('a long film asking for many files runs a few ffmpegs at a time, not all at once (minors round, review #16)', async () => {
    const dir = tmp()
    let now = 0, most = 0
    const run = async (_s: DeriveSpec, _in: string, out: string) => {
      most = Math.max(most, ++now)
      await new Promise((r) => setTimeout(r, 5))
      now--
      fs.writeFileSync(out, 'made')
    }
    const specs: DeriveSpec[] = Array.from({ length: 12 }, (_, i) => ({ kind: 'reverse', inSec: i, outSec: i + 1, input: { path: source(dir) } }))
    await Promise.all(specs.map((s) => ensureDerived(s, run, dir)))
    expect(most).toBeGreaterThan(1)
    expect(most).toBeLessThanOrEqual(4)
  })

  test('a failed job is not cached and leaves no file', async () => {
    const dir = tmp()
    const spec: DeriveSpec = { kind: 'stabilise', input: { path: source(dir) } }
    await expect(ensureDerived(spec, async (_s, _i, out) => { fs.writeFileSync(out, 'half'); throw new Error('no stabiliser') }, dir)).rejects.toThrow('no stabiliser')
    expect(fs.existsSync(deriveFile(spec, dir))).toBe(false)
    const ok = await ensureDerived(spec, async (_s, _i, out) => fs.writeFileSync(out, 'made'), dir)
    expect(fs.readFileSync(ok, 'utf8')).toBe('made')
  })

  test('a chain is made input first', async () => {
    const dir = tmp()
    const src = source(dir)
    const spec: DeriveSpec = { kind: 'reverse', inSec: 0, outSec: 1, input: { kind: 'stabilise', input: { path: src } } }
    const seen: [string, string][] = []
    await ensureDerived(spec, async (s, input, out) => { seen.push([s.kind, input]); fs.writeFileSync(out, s.kind) }, dir)
    expect(seen.map(([k]) => k)).toEqual(['stabilise', 'reverse'])
    expect(seen[0][1]).toBe(src)
    expect(fs.readFileSync(seen[1][1], 'utf8')).toBe('stabilise')
  })

  test('a long curve sound takes one input and reads its graph from a file (review #4)', () => {
    const path = 'C:/Users/someone/Programming/raccoon-studio/app/projects/movies/0f3c2a1e-1111-2222-3333-444455556666/assets/a-long-clip-name.mp4'
    const c = { id: 'c', assetId: 'a', startSec: 0, inSec: 0, outSec: 20, volume: 1, speed: { rate: 1, curve: { preset: 'bullet' as const, points: CURVE_PRESETS.bullet } } }
    const spec = clipNeeds(c, { id: 'a', kind: 'video', source: 'imported', path, filename: 'a.mp4', durationSec: 30, hasAudio: true }, 24).sound as Extract<DeriveSpec, { kind: 'sound' }>
    const args = soundArgs(spec, path, '/c/o.wav', '/tmp/graph.txt')
    expect(args.filter((a) => a === '-i')).toHaveLength(1)
    expect(args[args.indexOf('-filter_complex_script') + 1]).toBe('/tmp/graph.txt')
    expect(args.join(' ').length).toBeLessThan(1000)
    expect(soundGraph(spec)).toMatch(/^\[0:a\]asplit=\d+/)
  })
})


describe('how many source frames one Smooth job takes (part 7 review)', () => {
  test("the source, RIFE's frames and the copy that drops the overlap all count", () => {
    // 1024×1024 at 24 → 48 (ratio 2): 6e9 / (12 × 1048576 × (1 + 2 × 2)) = 95.4.
    expect(smoothChunkFrames(1024 * 1024, 2)).toBe(95)
  })
})
