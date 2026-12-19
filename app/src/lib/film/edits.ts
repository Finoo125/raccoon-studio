import fs from 'fs'
import path from 'path'
import type { ComfyUIPrompt } from '@/types/comfyui'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { minimaxH3Workflow, h3EditFrames, H3_CONTEXT_FRAMES, H3_FPS } from '@/lib/workflows/minimax-h3'
import { videoEditTaskById, videoTaskInputProblem, type VideoEditTaskId } from '@/lib/workflows/video-edit-tasks'
import { probeEditSource, type ClipProbe } from '@/lib/video/probe-source'
import { clipPath } from '@/lib/video/clip-root'
import { runFfmpeg } from '@/lib/movies/run-ffmpeg'
import { prismCompactNow } from './installed'
import { FILM_DRAFT_FORM, FILM_PATH } from './render-request'
import { isOutputClip } from './prefills'

/**
 * Film Studio's long-video edits (its design 2026-12-09 "helper edits"): one edit over a run of clips that continue
 * each other (takes joined by Continue), rendered window by window in one Film API job. Each window is one clip, its
 * source padded to H3's grid; from the second on, the window before, finished, is frozen at its head (`editCarry`), so
 * the change runs on across the join.
 */

/** Edit Video's H3 tasks over the whole clip with no frame of their own: the ones a run takes. */
export const EDIT_RUN_TASKS: VideoEditTaskId[] = [
  'change', 'outfit', 'swap-head', 'swap-person', 'new-background', 'weather', 'relight', 'colour-look', 'restyle', 'remove',
]
export const MAX_EDIT_SOURCES = 12
/** The job's folder for the windows' sources: hidden, so a job read back from disk (`fromDisk`) never lists them. */
export const WINDOWS_DIR = '.windows'
/** Swap person's face check names its crop after this, in ComfyUI's input folder: one per job (its next step removes it). */
export const faceCheckPrefix = (jobId: string) => `film_edit_face_${jobId}`
/** A job's `warning` when Swap person renders without the face swap it ends with. */
export const unswapped = (why: string) => `Rendered without the face swap: ${why}`

export interface FilmEditRequest {
  /** Clips under ComfyUI's output (Raccoon's gallery or film/), in order, each continuing the one before. */
  sources: string[]
  task: VideoEditTaskId
  words: string
  /** The task's picture (input/film/…): the person, the outfit, the place. */
  picture?: string
  /** Start after an edited clip: `clip` (finished) is carried into the first window, `source` is the clip it edited. */
  carry?: { clip: string; source: string }
  seed: number
}

/** What a job keeps to render its next window: as data, so it survives a restart. */
export interface FilmEditFollowUp {
  task: 'edit'
  /** The edit, without its source (one seed for every window). */
  params: VideoGenerationParams
  sources: string[]
  /** The window to render next. */
  at: number
  /** What is carried into window `at`. */
  carry?: { clip: string; source: string }
  /** The step running now is Swap person's face check on this picture. */
  face?: string
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const filmPath = (v: unknown): v is string => typeof v === 'string' && FILM_PATH.test(v)
const FIELDS = ['sources', 'task', 'words', 'picture', 'carry', 'seed']

/** `POST edits`' body, checked: every file name ends up in a graph or an ffmpeg command line. */
export function filmEditRequest(body: unknown): FilmEditRequest | { error: string } {
  if (!isObj(body)) return { error: 'The request must be a JSON object' }
  for (const key of Object.keys(body)) if (!FIELDS.includes(key)) return { error: `Unknown field: ${key}` }
  const { sources, task, words = '', picture, carry, seed } = body
  if (!Array.isArray(sources) || !sources.length || sources.length > MAX_EDIT_SOURCES || !sources.every(isOutputClip)) {
    return { error: `Invalid sources: 1 to ${MAX_EDIT_SOURCES} clips in ComfyUI's output folder` }
  }
  if (!EDIT_RUN_TASKS.includes(task as VideoEditTaskId)) return { error: `Invalid task: one of ${EDIT_RUN_TASKS.join(', ')}` }
  if (typeof words !== 'string' || words.length > 20_000) return { error: 'Invalid words' }
  if (picture !== undefined && !filmPath(picture)) return { error: 'Invalid picture' }
  if (carry !== undefined && !(isObj(carry) && Object.keys(carry).length === 2 && isOutputClip(carry.clip) && isOutputClip(carry.source))) {
    return { error: 'Invalid carry: { clip, source }' }
  }
  if (seed !== undefined && !(Number.isInteger(seed) && (seed as number) >= 0 && (seed as number) <= 0xffffffffffff)) return { error: 'Invalid seed' }
  const t = videoEditTaskById(task as VideoEditTaskId)
  if (picture && !t.picture) return { error: `${t.label} takes no picture` }
  return {
    sources: sources as string[], task: t.id, words: words.trim(), ...(picture ? { picture } : {}),
    ...(carry ? { carry: carry as FilmEditRequest['carry'] } : {}), seed: (seed as number | undefined) ?? Math.floor(Math.random() * 9_999_999_999),
  }
}

/** The edit every window renders: a film draft at the video form's last film checkpoint and memory mode. */
export function editRunParams(r: FilmEditRequest, form?: Partial<VideoGenerationParams>): VideoGenerationParams | { error: string } {
  const t = videoEditTaskById(r.task)
  const p = {
    ...minimaxH3Workflow.defaultParams, ...FILM_DRAFT_FORM,
    ...(form?.h3Checkpoint ? { h3Checkpoint: form.h3Checkpoint } : {}), ...(form?.vramMode ? { vramMode: form.vramMode } : {}),
    mode: 'edit', prompt: r.words, seed: r.seed, editVideoTask: t.id, editKind: t.kind,
    ...(r.picture ? { editPictures: [r.picture], editPictureRoles: [t.picture!.role] } : {}),
  } as VideoGenerationParams
  const offer = t.offers[p.h3Checkpoint ?? 'base']
  if (offer !== true) return { error: offer }
  const problem = videoTaskInputProblem(t, p)
  return problem ? { error: problem } : p
}

/** Frames to add so `frames` lands on H3's 17n+5 grid. */
export const windowPad = (frames: number) => (17 - ((((frames - 5) % 17) + 17) % 17)) % 17

export interface WindowSource {
  /** The clip before (its length in frames at 24 fps): its last 39 frames come first; `sound`: it has some. */
  before?: { file: string; frames: number; sound: boolean }
  file: string
  /** The clip's length at 24 fps: what the window keeps. */
  frames: number
  width: number
  height: number
  /** The clip has sound (a silent clip before gives silence under the head); otherwise H3 makes its own, as Edit Video does. */
  sound: boolean
  out: string
}

/** A window's source length: the head, the clip, the pad to the grid. */
export function windowFrames(w: Pick<WindowSource, 'before' | 'frames'>): number {
  const n = (w.before ? H3_CONTEXT_FRAMES : 0) + w.frames
  return n + windowPad(n)
}

/**
 * ffmpeg args for a window's source: the clip before's last 39 frames (by its probed length, the frames its edited
 * window ends on), the clip, then its last frame repeated to the grid; at 24 fps and the clip's size, exactly
 * `windowFrames` long. Near-lossless: it only guides the edit.
 */
export function windowSourceArgs(w: WindowSource): string[] {
  const total = windowFrames(w)
  const fit = `fps=${H3_FPS},scale=${w.width}:${w.height},setsar=1`
  const sound = 'aresample=48000,aformat=channel_layouts=stereo'
  const s = w.before ? 1 : 0
  const parts = [`[${s}:v]${fit},setpts=PTS-STARTPTS[s]`]
  if (w.before) {
    const from = w.before.frames - H3_CONTEXT_FRAMES
    parts.push(`[0:v]${fit},trim=start_frame=${from}:end_frame=${w.before.frames},setpts=PTS-STARTPTS[h]`)
    parts.push(`[h][s]concat=n=2:v=1:a=0,tpad=stop_mode=clone:stop=${total}[v]`)
  } else {
    parts.push(`[s]tpad=stop_mode=clone:stop=${total}[v]`)
  }
  if (w.sound) {
    parts.push(`[${s}:a]${sound},asetpts=PTS-STARTPTS[sa]`)
    if (w.before) {
      const from = (w.before.frames - H3_CONTEXT_FRAMES) / H3_FPS
      parts.push(w.before.sound
        ? `[0:a]${sound},atrim=start=${from}:end=${w.before.frames / H3_FPS},asetpts=PTS-STARTPTS[ha]`
        : `anullsrc=r=48000:cl=stereo,atrim=duration=${H3_CONTEXT_FRAMES / H3_FPS}[ha]`)
      parts.push('[ha][sa]concat=n=2:v=0:a=1,apad[a]')
    } else {
      parts.push('[sa]apad[a]')
    }
  }
  return [
    '-y', ...(w.before ? ['-i', w.before.file] : []), '-i', w.file,
    '-filter_complex', parts.join(';'), '-map', '[v]', ...(w.sound ? ['-map', '[a]'] : ['-an']),
    '-frames:v', String(total), '-t', String(total / H3_FPS),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p',
    ...(w.sound ? ['-c:a', 'aac', '-b:a', '192k'] : []), w.out,
  ]
}

/** A film file in ComfyUI's output folder, on this disk; null when the folder is unknown or the file is not there. */
function onDisk(file: string): string | null {
  const cut = file.lastIndexOf('/')
  const abs = clipPath('output', file.slice(0, cut), file.slice(cut + 1))
  return abs && fs.existsSync(abs) ? abs : null
}

async function probe(file: string, abs: string): Promise<ClipProbe | { error: string }> {
  try {
    const p = await probeEditSource(abs)
    return 'error' in p ? { error: `${file}: ${p.error}` } : p
  } catch (e) {
    return { error: `Could not read ${file}: ${(e as Error).message}` }
  }
}

const tooLong = (file: string, frames: number) =>
  h3EditFrames(frames) === null ? `${file} is ${(frames / H3_FPS).toFixed(1)} s; an edit takes clips of up to 15 s` : null

/**
 * Why this run cannot render, or null: every clip on this disk, readable and up to 15.5 s; each clip a later window
 * starts from (all but the last, and a carry's) at least 39 frames long, so a run never fails halfway for it.
 */
export async function runProblem(r: Pick<FilmEditRequest, 'sources' | 'carry'>): Promise<string | null> {
  if (!clipPath('output', 'film', 'x')) return "Raccoon does not know ComfyUI's output folder (COMFYUI_OUTPUT_DIR)"
  const files = [...r.sources, ...(r.carry ? [r.carry.source, r.carry.clip] : [])]
  const missing = files.filter((f) => !onDisk(f))
  if (missing.length) return `Not in ComfyUI's output folder: ${missing.join(', ')}`
  const probes = await Promise.all(r.sources.map((f) => probe(f, onDisk(f)!)))
  for (const [i, p] of probes.entries()) {
    if ('error' in p) return p.error
    const long = tooLong(r.sources[i], p.frames)
    if (long) return long
    if (i < probes.length - 1 && p.frames < H3_CONTEXT_FRAMES) return shortHead(r.sources[i])
  }
  if (r.carry) {
    const b = await probe(r.carry.source, onDisk(r.carry.source)!)
    if ('error' in b) return b.error
    if (b.frames < H3_CONTEXT_FRAMES) return shortHead(r.carry.source)
  }
  return null
}

const shortHead = (file: string) => `${file} is shorter than the ${H3_CONTEXT_FRAMES} frames the next window carries (${(H3_CONTEXT_FRAMES / H3_FPS).toFixed(1)} s)`

/**
 * Window `f.at`'s graph: its source made with ffmpeg in the job's hidden folder, then the edit over it (keeping the
 * clip's own length, the carry frozen at its head). `next`: what the job renders after it, if anything.
 */
export async function buildWindow(jobId: string, f: FilmEditFollowUp, base: string):
  Promise<{ graph: ComfyUIPrompt; next?: FilmEditFollowUp } | { error: string }> {
  const n = f.at + 1
  const file = f.sources[f.at]
  const src = onDisk(file)
  if (!src) return { error: `${file} is not in ComfyUI's output folder` }
  const p = await probe(file, src)
  if ('error' in p) return p
  const long = tooLong(file, p.frames)
  if (long) return { error: long }
  let before: WindowSource['before']
  if (f.carry) {
    const abs = onDisk(f.carry.source)
    if (!abs || !onDisk(f.carry.clip)) return { error: `The clip carried into window ${n} is not in ComfyUI's output folder` }
    const b = await probe(f.carry.source, abs)
    if ('error' in b) return b
    if (b.frames < H3_CONTEXT_FRAMES) return { error: `${f.carry.source} is shorter than ${H3_CONTEXT_FRAMES} frames` }
    before = { file: abs, frames: b.frames, sound: b.hasAudio }
  }
  const dir = `film/${jobId}/${WINDOWS_DIR}`
  const name = `w${n}.mp4`
  const out = clipPath('output', dir, name)
  if (!out) return { error: "Raccoon does not know ComfyUI's output folder (COMFYUI_OUTPUT_DIR)" }
  // libx264 needs even sides; H3's clips always have them.
  const w: WindowSource = {
    ...(before ? { before } : {}), file: src, frames: p.frames, width: p.width - (p.width % 2), height: p.height - (p.height % 2),
    sound: p.hasAudio, out,
  }
  try {
    fs.mkdirSync(path.dirname(out), { recursive: true })
    await runFfmpeg(windowSourceArgs(w))
  } catch (e) {
    return { error: `Could not make window ${n}'s clip: ${(e as Error).message}` }
  }
  const params: VideoGenerationParams = {
    ...f.params, editSource: `${dir}/${name} [output]`, editSourceWidth: w.width, editSourceHeight: w.height,
    editSourceFrames: windowFrames(w), editSourceHasAudio: w.sound, editKeepFrames: p.frames,
    ...(f.carry ? { editCarry: f.carry.clip } : {}),
  }
  if (params.h3Checkpoint === 'prism') params.prismCompact = await prismCompactNow(base)
  try {
    const graph = minimaxH3Workflow.buildPrompt(params)
    return { graph, ...(n < f.sources.length ? { next: { task: 'edit', params: f.params, sources: f.sources, at: n } } : {}) }
  } catch (e) {
    return { error: (e as Error).message }
  }
}

/** A window's clip among a job's files: the edit saves one per window, in order. */
export const isClipFile = (f: string) => /\.(mp4|webm|mov|mkv)$/i.test(f)
