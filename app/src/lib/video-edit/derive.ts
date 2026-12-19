import { spawn } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { PROJECTS_DIR } from '@/lib/movies/projects'
import { ffmpegBin, friendlyFfmpegError } from '@/lib/movies/ffmpeg-bin'
import { probeMedia } from '@/lib/movies/ffprobe'
import { runComfyVideo } from './comfy-video'
import { chunkPlan, concatClips } from './comfy-chunks'
import { rifeGraph } from '@/lib/workflows/video-edit-rife'
import { ffmpegCaps } from './ffmpeg-caps'
import { specKey, type DeriveSpec, type DerivedFiles } from './derive-spec'

/**
 * Makes the files of `derive-spec.ts` (server only): once each, named by the spec and its source's modification time
 * (a source rendered again under its name is made again), written under a temporary name and renamed, so a half file
 * is never read. Two requests for one file share its job; a failure is kept for FAILED_MS (so a polling editor does not
 * retry it every second), then asked again.
 */

export const DERIVED_DIR = path.join(PROJECTS_DIR, '.cache', 'derived')
const FAILED_MS = 60_000
const RIFE_TIMEOUT_MS = 15 * 60_000

export type Runner = (spec: DeriveSpec, input: string, out: string) => Promise<void>
export type DeriveStatus = { state: 'ready'; path: string } | { state: 'running' | 'missing' } | { state: 'failed'; error: string }

const state: { jobs: Map<string, Promise<string>>; failed: Map<string, { error: string; at: number }> } =
  ((globalThis as { __raccoonDerive?: typeof state }).__raccoonDerive ??= { jobs: new Map(), failed: new Map() })

const sourceOf = (s: DeriveSpec): string => (s.kind === 'sound' ? s.path : 'path' in s.input ? s.input.path : sourceOf(s.input))

/**
 * Bumped when a made sound's recipe changes for the same spec: its name changes, so a file made before is never served
 * again. 2: run-up/run-out and crossfaded joins (Results #33); the files before clicked at every 0.25 s.
 */
const SOUND_VERSION = 2

export function deriveFile(spec: DeriveSpec, dir = DERIVED_DIR): string {
  let mtime = 0
  try { mtime = fs.statSync(sourceOf(spec)).mtimeMs } catch { /* a missing source fails when it is made */ }
  const version = spec.kind === 'sound' ? `|sound${SOUND_VERSION}` : ''
  const hash = crypto.createHash('sha1').update(`${specKey(spec)}|${mtime}${version}`).digest('hex')
  return path.join(dir, `${hash}.${spec.kind === 'sound' ? 'wav' : 'mp4'}`)
}

export function deriveStatus(spec: DeriveSpec, dir = DERIVED_DIR): DeriveStatus {
  const file = deriveFile(spec, dir)
  if (fs.existsSync(file)) return { state: 'ready', path: file }
  if (state.jobs.has(file)) return { state: 'running' }
  const f = state.failed.get(file)
  return f && Date.now() - f.at < FAILED_MS ? { state: 'failed', error: f.error } : { state: 'missing' }
}

/** The ready ones of these made files (on disk now), by spec key: what a plan reads. Each one used is marked as used. */
export function readyDerived(specs: DeriveSpec[], dir = DERIVED_DIR): DerivedFiles {
  const out: DerivedFiles = {}
  for (const spec of specs) {
    const st = deriveStatus(spec, dir)
    if (st.state !== 'ready') continue
    out[specKey(spec)] = st.path
    touch(st.path)
  }
  return out
}

const DAY_MS = 24 * 3600_000

/**
 * Mark a made file as used (its time is what the sweep reads), on every use: an export takes its files before it makes
 * the rest, and a sweep meanwhile must not take one it already holds as the least recently used.
 */
function touch(file: string) {
  try { fs.utimesSync(file, new Date(), new Date()) } catch { /* gone meanwhile */ }
}

/**
 * Keep the made-files folder in bounds: files unused for `maxAgeDays` go, then the least recently used until it holds
 * at most `maxBytes`. Files still being made (`.part`) are never touched, unless a day old: no job runs that long, so it
 * was left by a crash (minors round, review #16). A swept file is made again if needed.
 */
export function sweepDerived(dir: string, now: number, maxBytes = 20 * 2 ** 30, maxAgeDays = 30): void {
  let files: { file: string; size: number; at: number }[] = []
  const gone = (f: { file: string }) => { try { fs.rmSync(f.file, { force: true }); return true } catch { return false } }
  try {
    files = fs.readdirSync(dir).map((n) => {
      const file = path.join(dir, n)
      const st = fs.statSync(file)
      return { file, size: st.size, at: st.mtimeMs, part: n.includes('.part.') }
    }).filter((f) => {
      if (!f.part) return true
      if (now - f.at > DAY_MS) gone(f)
      return false
    })
  } catch { return }
  const kept = files.filter((f) => !(now - f.at > maxAgeDays * DAY_MS && gone(f))).sort((a, b) => a.at - b.at)
  let total = kept.reduce((n, f) => n + f.size, 0)
  for (const f of kept) {
    if (total <= maxBytes) break
    if (gone(f)) total -= f.size
  }
}

let lastSweep = 0

/**
 * How many made files are made at once: a project's 200 specs would otherwise start 200 ffmpeg runs together. Only the
 * run itself waits for a slot, never a chain's input (a slot held while its input waits for one would never free).
 */
const MAX_RUNNING = 2
const gate: { running: number; waiting: (() => void)[] } =
  ((globalThis as { __raccoonDeriveGate?: { running: number; waiting: (() => void)[] } }).__raccoonDeriveGate ??= { running: 0, waiting: [] })

async function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  while (gate.running >= MAX_RUNNING) await new Promise<void>((r) => gate.waiting.push(r))
  gate.running++
  try {
    return await fn()
  } finally {
    gate.running--
    gate.waiting.shift()?.()
  }
}

export function ensureDerived(spec: DeriveSpec, run: Runner = runDerive, dir = DERIVED_DIR): Promise<string> {
  const file = deriveFile(spec, dir)
  if (fs.existsSync(file)) { touch(file); return Promise.resolve(file) }
  const running = state.jobs.get(file)
  if (running) return running
  // ponytail: swept from here at most once an hour; a folder that fills faster than that is swept on the next make.
  if (Date.now() - lastSweep > 3600_000) { lastSweep = Date.now(); sweepDerived(dir, Date.now()) }
  const job = (async () => {
    const input = spec.kind === 'sound' ? spec.path : 'path' in spec.input ? spec.input.path : await ensureDerived(spec.input, run, dir)
    fs.mkdirSync(dir, { recursive: true })
    const ext = path.extname(file)
    const tmp = `${file.slice(0, -ext.length)}.part${ext}`
    try {
      await inTurn(() => run(spec, input, tmp))
      fs.renameSync(tmp, file)
      state.failed.delete(file)
      return file
    } catch (err) {
      fs.rmSync(tmp, { force: true })
      const error = err instanceof Error ? err.message : String(err)
      state.failed.set(file, { error, at: Date.now() })
      throw new Error(error)
    }
  })()
  state.jobs.set(file, job)
  job.then(() => state.jobs.delete(file), () => state.jobs.delete(file))
  return job
}

const s = (sec: number) => String(Number(sec.toFixed(6)))
const SR = 48000
/** A retimed sound's segments overlap by 10 ms and crossfade there. */
const XF = 480

/** `atempo` factors inside 0.5..2 whose product is the rate (none at 1). */
export function atempoFactors(rate: number): number[] {
  const out: number[] = []
  let r = rate
  while (r < 0.5 - 1e-9) { out.push(0.5); r /= 0.5 }
  while (r > 2 + 1e-9) { out.push(2); r /= 2 }
  if (Math.abs(r - 1) > 1e-9) out.push(Number(r.toFixed(6)))
  return out
}

/** The factors as a filter chain ('' at 1). */
export function atempoChain(rate: number): string {
  return atempoFactors(rate).map((f) => `atempo=${f}`).join(',')
}

/**
 * Media seconds read before a segment (its run-up, where the file has them) and after it (its run-out). `atempo`
 * swallows the start of its input (546–938 samples per stage at 48 kHz, measured at a burst's peak; it varies with the
 * content) and stops short at the end: a segment with neither came out up to 148 ms early and was padded with silence,
 * a click at every 0.25 s (Results #33). The run-up is cut by the average swallow, ATEMPO_LEAD.
 */
const ROLL = 0.1
const ATEMPO_LEAD = 768

/**
 * A retimed clip's sound as one filter graph: the file once, `asplit` into each moving segment (one input per segment
 * made a 20 s Bullet curve's command line 90 K characters, past Windows' 32,767, review #4). Each segment is the media
 * it plays (backwards for a reversed clip) with its run-up and run-out, at its speed (keeping the pitch: `atempo`; not:
 * `asetrate`, which keeps time exactly), cut to exactly its frames; a freeze is silence. Never one atempo for the
 * whole curve with `tempo` commands: each command drops ~40 ms (Results #33).
 */
export function soundGraph(spec: Extract<DeriveSpec, { kind: 'sound' }>): string {
  const moving = spec.segments.map((g, i) => [g, i] as const).filter(([g]) => g.rate !== 0)
  const chains: string[] = [`[0:a]asplit=${Math.max(1, moving.length)}${moving.map(([, i]) => `[m${i}]`).join('')}`]
  const last = spec.segments.length - 1
  spec.segments.forEach((g, i) => {
    // Every segment but the last runs XF samples on, under the next one's crossfade: the sum stays exact.
    const samples = Math.round((g.frames / spec.fps) * SR) + (i < last ? XF : 0)
    if (g.rate === 0) {
      chains.push(`anullsrc=r=${SR}:cl=stereo,atrim=end_sample=${samples}[p${i}]`)
      return
    }
    const u1 = g.u0 + (g.frames / spec.fps) * g.rate
    // Playback order: a reversed clip plays from the trim's end back; its run-up stays inside the trim (the file's
    // length is not known here), its run-out is the media before.
    const pre = Math.min(ROLL, spec.reverse ? g.u0 : spec.inSec + g.u0)
    const [a, b] = spec.reverse
      ? [Math.max(0, spec.outSec - u1 - ROLL), spec.outSec - g.u0 + pre]
      : [spec.inSec + g.u0 - pre, spec.inSec + u1 + ROLL]
    const factors = spec.keepPitch ? atempoFactors(g.rate) : []
    // Stage k swallows ATEMPO_LEAD of its own input, which the stages before it have already stretched.
    const leadSec = factors.reduce((sum, _, k) => sum + factors.slice(0, k).reduce((p, f) => p * f, 1), 0) * ATEMPO_LEAD / SR
    // Where the file has no media before the segment, atempo swallows silence instead (a clip at the file's start).
    const pad = factors.length ? Math.round((ROLL - pre) * SR) : 0
    const speed = (pad > 0 ? `adelay=delays=${pad}S:all=1,` : '') + (spec.keepPitch ? factors.map((f) => `atempo=${f},`).join('')
      : g.rate === 1 ? '' : `asetrate=${Math.round(SR * g.rate)},aresample=${SR},`)
    const drop = Math.max(0, Math.round(((pre + pad / SR - leadSec) / g.rate) * SR))
    chains.push(`[m${i}]atrim=start=${s(a)}:end=${s(b)},asetpts=PTS-STARTPTS${spec.reverse ? ',areverse' : ''},`
      + `aformat=sample_rates=${SR}:channel_layouts=stereo,${speed}atrim=start_sample=${drop},asetpts=PTS-STARTPTS,apad,atrim=end_sample=${samples}[p${i}]`)
  })
  // A sound of freezes only: its split output goes nowhere.
  if (moving.length === 0) chains.push('[m]anullsink')
  if (last === 0) chains.push('[p0]anull[out]')
  for (let i = 1; i <= last; i++) {
    chains.push(`${i === 1 ? '[p0]' : `[j${i - 1}]`}[p${i}]acrossfade=ns=${XF}:c1=qsin:c2=qsin${i === last ? '[out]' : `[j${i}]`}`)
  }
  return chains.join(';')
}

/** ffmpeg's arguments for a retimed sound, its graph in `graphFile` (`soundGraph`). */
export function soundArgs(spec: Extract<DeriveSpec, { kind: 'sound' }>, input: string, out: string, graphFile: string): string[] {
  return ['-y', '-i', input, '-filter_complex_script', graphFile, '-map', '[out]', '-c:a', 'pcm_s16le', '-ar', String(SR), out]
}

/** A made picture: near lossless, BT.709 tags (the export tags every source so), no sound. */
const PICTURE_OUT = ['-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-pix_fmt', 'yuv420p', '-g', '24',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']

/**
 * A made file's ffmpeg run may take long (stabilising a long take) but never forever: past this it is killed and the
 * made file fails (long-film round: a hung ffmpeg held an export at "Making…" with no way out).
 */
export const DERIVE_TIMEOUT_MS = 30 * 60_000

export function runFfmpeg(args: string[], cwd?: string, timeoutMs = DERIVE_TIMEOUT_MS): Promise<void> {
  const bin = ffmpegBin()
  return new Promise((resolve, reject) => {
    let tail = ''
    let timedOut = false
    const p = spawn(bin, ['-hide_banner', '-loglevel', 'error', ...args], { cwd, windowsHide: true })
    const timer = setTimeout(() => { timedOut = true; p.kill() }, timeoutMs)
    p.stderr.on('data', (d: Buffer) => { tail = (tail + d.toString()).slice(-4000) })
    p.on('error', (err) => { clearTimeout(timer); reject(new Error(friendlyFfmpegError(err, bin))) })
    p.on('close', (code) => {
      clearTimeout(timer)
      if (timedOut) reject(new Error(`Making the file took too long (${Math.round(timeoutMs / 60_000)} min)`))
      else if (code === 0) resolve()
      else reject(new Error(tail.trim().split('\n').slice(-3).join('\n') || `ffmpeg exited ${code}`))
    })
  })
}
const ffmpeg = runFfmpeg

/**
 * Stabilise (Results #5): detect, then transform in a run of its own with a single-threaded decoder and no other filter
 * (with a threaded decoder vidstabtransform crashed ffmpeg 1 run in 3). The motion file is named relative to a work
 * folder: vidstab's own option parser trips on a Windows drive colon.
 */
async function stabilise(input: string, out: string) {
  if (!(await ffmpegCaps()).vidstab) throw new Error('This ffmpeg cannot stabilise (it was built without libvidstab)')
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'raccoon-vidstab-'))
  try {
    await ffmpeg(['-i', input, '-vf', 'vidstabdetect=shakiness=5:accuracy=15:result=motion.trf', '-f', 'null', '-'], work)
    await ffmpeg(['-y', '-threads', '1', '-i', input, '-vf', 'vidstabtransform=input=motion.trf:smoothing=10:zoom=0:optzoom=1', ...PICTURE_OUT, out], work)
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

/** What one Smooth job may hold in ComfyUI, float32 RGB (12 bytes a pixel). */
const RIFE_CHUNK_BYTES = 6e9

/**
 * The source frames one Smooth job may take at `px` pixels a frame and `ratio` frames out per frame in: it holds the
 * source, RIFE's frames and, in a chunk, the copy `ImageFromBatch` makes to drop the overlap (part 7 review).
 */
export const smoothChunkFrames = (px: number, ratio: number): number => Math.floor(RIFE_CHUNK_BYTES / (12 * px * (1 + 2 * ratio)))

/**
 * Smooth slow motion: RIFE on ComfyUI, straight to its queue (never `postPrompt`, which would flush its models), over the
 * window. A window whose frames would pass `RIFE_CHUNK_BYTES` is made in chunks (`chunkPlan`) and joined, so the rate the
 * clip asks for is never lowered for memory (part 7).
 */
async function rife(input: string, fps: number, out: string, window?: { inSec: number; outSec: number }) {
  const probe = await probeMedia(input)
  const sourceFps = probe.fps ?? 24
  const prefix = `video-editing-derived/${path.basename(out, path.extname(out))}`
  const what = 'Smooth slow motion'
  const ratio = fps / sourceFps
  const start = window ? Math.round(window.inSec * sourceFps) : 0
  const frames = window ? Math.round((window.outSec - window.inSec) * sourceFps) : Math.round(probe.videoDurationSec * sourceFps)
  const px = (probe.width ?? 1024) * (probe.height ?? 1024)
  const maxFrames = Number(process.env.RACCOON_SMOOTH_CHUNK_FRAMES) || smoothChunkFrames(px, ratio)
  if (frames <= maxFrames) {
    await runComfyVideo(rifeGraph(input, sourceFps, fps, prefix, window), out, { what, timeoutMs: RIFE_TIMEOUT_MS })
    return
  }
  const chunks = chunkPlan(frames, maxFrames, ratio)
  const made: string[] = []
  try {
    for (const [i, c] of chunks.entries()) {
      const file = path.join(os.tmpdir(), `raccoon-smooth-${crypto.randomUUID()}.mp4`)
      made.push(file)
      const graph = rifeGraph(input, sourceFps, fps, `${prefix}-${i}`, undefined, { ...c, skip: start + c.skip })
      await runComfyVideo(graph, file, { what: `${what} (part ${i + 1} of ${chunks.length})`, timeoutMs: RIFE_TIMEOUT_MS })
    }
    await concatClips(made, out)
  } finally {
    for (const f of made) fs.rmSync(f, { force: true })
  }
}

/**
 * Decoded frames one Play backwards run may hold: ffmpeg's `reverse` keeps every frame of its input in memory (a minute of
 * 1080p30 is ~5.6 GB, of 4K60 10-bit ~90 GB). Over it, the trim is reversed in pieces that each fit, joined last first.
 */
const REVERSE_BYTES = 1.5e9

async function reverse(input: string, inSec: number, outSec: number, out: string) {
  const probe = await probeMedia(input)
  // 3 bytes a pixel covers 10-bit 4:2:0 and 8-bit 4:4:4.
  const perSec = (probe.width ?? 3840) * (probe.height ?? 2160) * 3 * (probe.fps ?? 60)
  const step = Number(process.env.RACCOON_REVERSE_PIECE_SEC) || Math.max(0.5, REVERSE_BYTES / perSec)
  const cuts: [number, number][] = []
  for (let a = inSec; a < outSec - 1e-6; a += step) cuts.push([a, Math.min(outSec, a + step)])
  // Each piece is cut on the source's own timestamps (as one run would), decoding from a second before it.
  const piece = ([a, b]: [number, number], file: string) => ffmpeg(['-y', '-copyts', '-start_at_zero', '-ss', s(Math.max(0, a - 1)), '-i', input,
    '-vf', `trim=start=${s(a)}:end=${s(b)},setpts=PTS-STARTPTS,reverse`, ...PICTURE_OUT, file])
  if (cuts.length === 1) return piece(cuts[0], out)
  const made: string[] = []
  try {
    for (const c of cuts.reverse()) {
      const file = path.join(os.tmpdir(), `raccoon-reverse-${crypto.randomUUID()}.mp4`)
      made.push(file)
      await piece(c, file)
    }
    await concatClips(made, out)
  } finally {
    for (const f of made) fs.rmSync(f, { force: true })
  }
}

export const runDerive: Runner = async (spec, input, out) => {
  switch (spec.kind) {
    case 'stabilise': return stabilise(input, out)
    case 'dense':
      if (spec.how === 'rife') return rife(input, spec.fps, out, spec.window)
      return ffmpeg(['-y', '-i', input, '-vf', `framerate=fps=${spec.fps}`, '-r', String(spec.fps), ...PICTURE_OUT, out])
    case 'reverse':
      return reverse(input, spec.inSec, spec.outSec, out)
    case 'sound': {
      const graph = path.join(os.tmpdir(), `raccoon-sound-${crypto.randomUUID()}.txt`)
      fs.writeFileSync(graph, soundGraph(spec))
      try { return await ffmpeg(soundArgs(spec, input, out, graph)) } finally { fs.rmSync(graph, { force: true }) }
    }
  }
}
