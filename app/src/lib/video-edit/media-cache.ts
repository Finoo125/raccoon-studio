import { spawn } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { ffmpegBin } from '@/lib/movies/ffmpeg-bin'
import { probeMedia } from '@/lib/movies/ffprobe'
import { PROJECTS_DIR } from '@/lib/movies/projects'
import { detectBeats } from './beats'
import { stillInput } from './still-input'
import { writeOnce } from './grade-files'

/**
 * Timeline pictures made once per file on the server and kept on disk: a waveform's peaks and a strip of thumbnail
 * frames. Keyed by the file's path and modification time, so a re-render of the same name is redrawn.
 */

const CACHE_DIR = path.join(PROJECTS_DIR, '.cache')

/** The loudest sample per bucket, 0..255. */
export function peaksFromPcm(samples: Int16Array, buckets: number): Uint8Array {
  const out = new Uint8Array(buckets)
  const n = samples.length
  for (let i = 0; i < buckets; i++) {
    const start = Math.floor((i * n) / buckets)
    const end = Math.max(start + 1, Math.floor(((i + 1) * n) / buckets))
    let max = 0
    for (let j = start; j < end && j < n; j++) max = Math.max(max, Math.abs(samples[j]))
    out[i] = Math.min(255, Math.round((max / 32767) * 255))
  }
  return out
}

type Kind = 'peaks' | 'strip' | 'envelope' | 'beats'

export function cacheKey(filePath: string, mtimeMs: number, kind: Kind, n: number): string {
  const hash = crypto.createHash('sha1').update(`${filePath}|${mtimeMs}|${kind}|${n}`).digest('hex')
  return `${hash}.${kind === 'strip' ? 'jpg' : 'json'}`
}

function ffmpegOut(args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let err = ''
    const p = spawn(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', ...args])
    p.stdout.on('data', (d: Buffer) => chunks.push(d))
    p.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000) })
    p.on('error', reject)
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(err || `ffmpeg exited ${code}`))))
  })
}

/** Read the cached result, or make it; a `make` that answers null (no sound) is not cached. */
const cacheFile = (filePath: string, kind: Kind, n: number) => path.join(CACHE_DIR, cacheKey(filePath, fs.statSync(filePath).mtimeMs, kind, n))

async function cached<T extends Buffer | null>(filePath: string, kind: Kind, n: number, make: () => Promise<T>): Promise<T> {
  const file = cacheFile(filePath, kind, n)
  try {
    return fs.readFileSync(file) as T
  } catch {
    const data = await make()
    if (data === null) return data
    await writeOnce(file, async (tmp) => fs.writeFileSync(tmp, data))
    return data
  }
}

/** A cached list of numbers; a file that does not parse (one cut short before writes were atomic) is made again. */
async function cachedNumbers(filePath: string, kind: Kind, n: number, make: () => Promise<Buffer | null>): Promise<number[]> {
  for (let tries = 0; ; tries++) {
    const data = await cached(filePath, kind, n, make)
    if (!data) return []
    try {
      return JSON.parse(data.toString()) as number[]
    } catch {
      fs.rmSync(cacheFile(filePath, kind, n), { force: true })
      if (tries > 0) return []
    }
  }
}

/**
 * A sound's (or a clip's sound) peaks: mono at 8 kHz, one value per bucket; none for a file without sound. Throws when
 * the sound can not be read, as the envelope and the beats do.
 */
export async function peaksFor(filePath: string, buckets: number): Promise<number[]> {
  return cachedNumbers(filePath, 'peaks', buckets, async () => {
    const pcm = await pcmOf(filePath, 8000)
    return pcm ? Buffer.from(JSON.stringify([...peaksFromPcm(pcm, buckets)])) : null
  })
}

/** A file's sound as mono 16-bit samples at `rate`; null when it has none. A sound ffmpeg can not read throws: it is not silence (B-14). */
async function pcmOf(filePath: string, rate: number): Promise<Int16Array | null> {
  const pcm = await ffmpegOut(['-i', filePath, '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', '-']).catch(async (err: unknown) => {
    // ffmpeg fails the same way on a file without sound: ffprobe tells the two apart.
    if (await probeMedia(filePath).then((p) => p.hasAudio, () => true)) throw err
    return Buffer.alloc(0)
  })
  if (pcm.length < 2) return null
  const copy = new Uint8Array(pcm.length - (pcm.length % 2))
  copy.set(pcm.subarray(0, copy.length))
  return new Int16Array(copy.buffer)
}

/** The loudness per 50 ms hop, in dBFS (RMS, floor -90, one decimal): what "Quieter when people talk" reads. */
export function envelopeFromPcm(samples: Int16Array, rate: number, hopSec: number): number[] {
  const hop = rate * hopSec
  const out: number[] = []
  for (let i = 0; Math.floor(i * hop) < samples.length; i++) {
    const a = Math.floor(i * hop)
    const b = Math.min(samples.length, Math.floor((i + 1) * hop))
    let sum = 0
    for (let j = a; j < b; j++) sum += samples[j] * samples[j]
    const rms = Math.sqrt(sum / Math.max(1, b - a)) / 32768
    out.push(Math.round(Math.max(-90, rms > 0 ? 20 * Math.log10(rms) : -90) * 10) / 10)
  }
  return out
}

/** A file's envelope (`envelopeFromPcm` at 11025 Hz, 50 ms hops), cached; [] when it has no sound (never cached). */
export async function envelopeFor(filePath: string): Promise<number[]> {
  return cachedNumbers(filePath, 'envelope', 50, async () => {
    const pcm = await pcmOf(filePath, 11025)
    return pcm ? Buffer.from(JSON.stringify(envelopeFromPcm(pcm, 11025, 0.05))) : null
  })
}

/** A file's beats in seconds (`detectBeats` on its sound at 11025 Hz), cached; [] when it has none. */
export async function beatsFor(filePath: string): Promise<number[]> {
  return cachedNumbers(filePath, 'beats', 1, async () => {
    const pcm = await pcmOf(filePath, 11025)
    return pcm ? Buffer.from(JSON.stringify(detectBeats(Float32Array.from(pcm, (v) => v / 32768), 11025))) : null
  })
}

/** `n` frames spread over the file, side by side in one JPEG, each `h` px tall. A still picture is repeated. */
export async function stripFor(filePath: string, durationSec: number, n: number, h: number): Promise<Buffer> {
  return cached(filePath, 'strip', n * 1000 + h, () => {
    const isStill = durationSec <= 0
    const still = isStill ? stillInput(filePath, 1, n) : { args: ['-i', filePath], filter: '' }
    const rate = isStill ? '1' : `${n}/${Math.max(0.1, durationSec)}`
    return ffmpegOut([...still.args, '-vf', `${still.filter}fps=${rate},scale=-2:${h},tile=${n}x1`, '-frames:v', '1', '-q:v', '5', '-f', 'image2', '-c:v', 'mjpeg', '-'])
  })
}
