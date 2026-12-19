import { execFile } from 'child_process'
import { createHash } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { probeMedia } from '@/lib/movies/ffprobe'
import { runFfmpeg } from '@/lib/movies/run-ffmpeg'
import { ffmpegBin } from '@/lib/movies/ffmpeg-bin'
import { clipPath } from '@/lib/video/clip-root'
import { MAX_SAMPLE_S, parseMaxVolume, sampleProblem } from './voices'
import { sampleArgs } from './sample-ffmpeg'

/** Server-only: the files behind a voice (ffmpeg conversions, ComfyUI's input folder). */

const execFileAsync = promisify(execFile)

const split = (rel: string) => {
  const i = rel.lastIndexOf('/')
  return { dir: i < 0 ? '' : rel.slice(0, i), name: rel.slice(i + 1) }
}

/**
 * An output-relative file (a take, a gallery clip) as something ffmpeg reads: the file on disk, else ComfyUI's
 * `/view` (the output folder is unknown without COMFYUI_OUTPUT_DIR). Null for a path that climbs out.
 */
export function outputSource(rel: string): string | null {
  const norm = path.posix.normalize(rel.replace(/\\/g, '/'))
  if (!norm || norm === '.' || norm.startsWith('..') || path.posix.isAbsolute(norm) || /^[a-z]:/i.test(norm)) return null
  const { dir, name } = split(norm)
  const local = clipPath('output', dir, name)
  if (local && fs.existsSync(local)) return local
  return `${getComfyUIBase()}/view?${new URLSearchParams({ filename: name, subfolder: dir, type: 'output' })}`
}

/** The loudest moment of a sound file in dB (ffmpeg `volumedetect`); undefined when ffmpeg says nothing readable. */
async function maxVolumeDb(file: string): Promise<number | undefined> {
  const { stderr } = await execFileAsync(ffmpegBin(), ['-hide_banner', '-nostats', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'])
  return parseMaxVolume(stderr) ?? undefined
}

/** A temp folder for one request; remove it with `fs.rmSync(dir, { recursive: true, force: true })`. */
export const scratchDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'raccoon-voice-'))

/** A local file into ComfyUI's input folder (overwriting); its input-relative path. */
export async function uploadInput(local: string, subfolder: string, name: string): Promise<string> {
  const form = new FormData()
  form.append('image', new Blob([fs.readFileSync(local)]), name)
  form.append('type', 'input')
  form.append('subfolder', subfolder)
  form.append('overwrite', 'true')
  const res = await fetch(`${getComfyUIBase()}/upload/image`, { method: 'POST', body: form })
  if (!res.ok) throw new Error(`ComfyUI refused the file: ${await res.text()}`)
  const stored = (await res.json()) as { name: string; subfolder?: string }
  return [stored.subfolder, stored.name].filter(Boolean).join('/')
}

/** Best effort: ComfyUI has no delete, so input-relative files are removed on disk when its folder is known. */
export function removeInputs(files: string[]): void {
  for (const f of files) {
    const { dir, name } = split(f)
    const p = clipPath('input', dir, name)
    if (p) fs.rmSync(p, { force: true })
  }
}

/**
 * One stretch of `source` as the two copies a voice needs, uploaded to `input/voices/`: `<id>.wav` (48 kHz mono,
 * what VoxCPM2 clones) and `<id>-h3.wav` (32 kHz stereo, what H3 reads). A stretch under 3 s is refused.
 */
export async function makeVoiceSamples(
  source: string, startS: number, endS: number, id: string,
): Promise<{ sample: string; h3Sample: string } | { problem: string }> {
  const dir = scratchDir()
  try {
    const clone = path.join(dir, `${id}.wav`)
    const h3 = path.join(dir, `${id}-h3.wav`)
    const end = Math.min(endS, startS + MAX_SAMPLE_S)
    await runFfmpeg(sampleArgs(source, clone, startS, end, { rate: 48000, channels: 1 }))
    const problem = sampleProblem((await probeMedia(clone)).durationSec, await maxVolumeDb(clone))
    if (problem) return { problem }
    await runFfmpeg(sampleArgs(source, h3, startS, end, { rate: 32000, channels: 2 }))
    return { sample: await uploadInput(clone, 'voices', `${id}.wav`), h3Sample: await uploadInput(h3, 'voices', `${id}-h3.wav`) }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const H3_LINE_ARGS = ['-vn', '-ac', '2', '-ar', '32000', '-c:a', 'pcm_s16le']

/**
 * The H3 copy's file name: a hash of the take (output-relative, a take is never overwritten) and the conversion, so
 * sending the same take again overwrites its copy instead of adding one per click.
 */
export function h3LineName(take: string): string {
  const key = `${path.posix.normalize(take.replace(/\\/g, '/'))}|${H3_LINE_ARGS.join(' ')}`
  return `${createHash('sha256').update(key).digest('hex').slice(0, 16)}.wav`
}

/** A whole kept take (`take`, output-relative; `source`, what ffmpeg reads) as H3 reads it, in `input/voices/lines/`. */
export async function makeH3Line(source: string, take: string): Promise<{ input: string; seconds: number }> {
  const dir = scratchDir()
  try {
    const name = h3LineName(take)
    const out = path.join(dir, name)
    await runFfmpeg(['-y', '-i', source, ...H3_LINE_ARGS, out])
    const seconds = (await probeMedia(out)).durationSec
    return { input: await uploadInput(out, 'voices/lines', name), seconds }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
