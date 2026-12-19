import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import type { ComfyUIPrompt } from '@/types/comfyui'
import { readJson, writeJson } from '@/lib/system/json-store'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { postPrompt } from '@/lib/comfyui/server-submit'
import { missingFiles, missingFilesMessage, nodeErrorsOf } from '@/lib/comfyui/missing-file'
import { renderStatus, type HistoryEntry } from '@/lib/comfyui/history-status'
import { probeMedia } from '@/lib/movies/ffprobe'
import { getWorkflow } from '@/lib/workflows'
import { intoFilmFolder, loaderFiles } from './graph'
import { ensureFilmSocket, filmProgress, FILM_CLIENT_ID, setFilmPromptEnd } from './progress'
import { readInstalled, COMFY_READ_TIMEOUT_MS } from './installed'
import { filmImagePlan, isFilmOutput } from './image-request'
import { buildWindow, faceCheckPrefix, isClipFile, unswapped, type FilmEditFollowUp } from './edits'
import { isNoFaceError } from '@/lib/workflows/video-face-swap'
import { clipPath } from '@/lib/video/clip-root'


const execFileAsync = promisify(execFile)

export type FilmJobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled'

export interface FilmJob {
  id: string
  kind: 'render' | 'finish' | 'image' | 'edit' | 'face-swap'
  /** The prompt running now; with a follow-up, the follow-up's. */
  promptId: string
  status: FilmJobStatus
  /** What made the take: the request, the seed, the model files. Echoed back to Film Studio as given. */
  recipe: Record<string, unknown>
  createdAt: number
  startedAt?: number
  /** With a follow-up: when the step running now started (`startedAt` stays the first step's). */
  stepStartedAt?: number
  endedAt?: number
  /**
   * Relative to ComfyUI's output folder, always with `/`. While a follow-up runs,
   * the first step's: a follow-up that fails or is cancelled still lists them, so
   * Film Studio never deletes a finished picture with the job. An edit's: every finished window's clip, in order.
   */
  files: string[]
  error?: string
  /** The job renders, but without something that was asked for: what and why (Swap person without its face swap). */
  warning?: string
  /** One step still to run once this one is done (expand to the film's shape; an edit's next window), as data: it survives a restart. */
  next?: FilmFollowUp
  /** Prompt ids of the steps already finished. */
  steps?: string[]
}

export interface FilmExpandFollowUp { task: 'expand'; aspect: number; engine: string; seed: number; prompt?: string }
export type FilmFollowUp = FilmExpandFollowUp | FilmEditFollowUp

export type FilmJobView = FilmJob & { progress?: { value: number; max: number } }

/** A job id as `crypto.randomUUID()` mints it; routes refuse anything else before touching disk. */
export const FILM_JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** `signal`: the Film API request; a caller gone while its submit waited for the GPU gets nothing posted. */
export interface FilmDeps { base: string; outputDir: string; fetcher: typeof fetch; signal?: AbortSignal }

export const filmDeps = (signal?: AbortSignal): FilmDeps =>
  ({ base: getComfyUIBase(), outputDir: process.env.COMFYUI_OUTPUT_DIR ?? '', fetcher: fetch, ...(signal ? { signal } : {}) })

const FILE = 'film-jobs.json'
// ponytail: capped list; Film Studio deletes jobs once it has the files.
const MAX_JOBS = 1000
const TERMINAL = new Set<FilmJobStatus>(['done', 'error', 'cancelled'])

const readJobs = () => readJson<FilmJob[]>(FILE, [])
const findJob = (id: string) => readJobs().find((j) => j.id === id) ?? null

// Every write below reads the list again and writes in one synchronous step, so two
// routes never overwrite each other's jobs.
function addJob(job: FilmJob): void {
  writeJson(FILE, [job, ...readJobs()].slice(0, MAX_JOBS))
}

/**
 * Store `next` only if the job still has the status and prompt `prev` was read
 * with. A status poll waits on ComfyUI between its read and its write; a cancel,
 * a delete or another poll's follow-up that lands in that gap wins, and a deleted
 * job never comes back. No
 * write when nothing changed (a running job is polled every few seconds).
 * Returns what is stored now, null once the job is gone.
 */
function updateJob(prev: FilmJob, next: FilmJob): FilmJob | null {
  const list = readJobs()
  const i = list.findIndex((j) => j.id === prev.id)
  if (i < 0) return null
  if (list[i].status !== prev.status || list[i].promptId !== prev.promptId || JSON.stringify(list[i]) === JSON.stringify(next)) return list[i]
  list[i] = next
  writeJson(FILE, list)
  return next
}

interface NodeError {
  class_type?: string
  errors?: { type?: string; message?: string; details?: string; extra_info?: { input_name?: string; received_value?: unknown } }[]
}

/**
 * Hand one film graph to ComfyUI. Its saves go to output/film/<jobId>/, it runs
 * under the film client id (progress + previews), and it passes the same
 * server-side flush as every other submit. Nothing is stored unless ComfyUI
 * accepted the whole graph, so a refusal leaves no job behind.
 */
export async function submitFilmJob(
  kind: FilmJob['kind'], graph: ComfyUIPrompt, recipe: Record<string, unknown>, d: FilmDeps = filmDeps(), next?: FilmFollowUp,
  // An edit's first window is made in the job's folder before its graph is posted.
  id: string = crypto.randomUUID(), warning?: string,
): Promise<{ job: FilmJob } | SubmitError> {
  const r = await postFilmGraph(graph, id, d)
  if ('error' in r) return r
  const job: FilmJob = { id, kind, promptId: r.promptId, status: 'queued', recipe, createdAt: Date.now(), files: [], ...(warning ? { warning } : {}), ...(next ? { next } : {}) }
  addJob(job)
  return { job }
}

/** The words of a refusal (`{ error: string }` or ComfyUI's `{ error: { message, details } }`), not its JSON. */
function refusalWords(text: string): string {
  try {
    const e = (JSON.parse(text) as { error?: string | { message?: string; details?: string } }).error
    if (typeof e === 'string') return e
    if (e?.message) return e.details ? `${e.message} (${e.details})` : e.message
  } catch { /* not JSON: as it came */ }
  return text
}

export type SubmitError = { error: string; status: 409 | 422 | 502; missing?: string[] }

/** One graph of job `id` to ComfyUI, saving into output/film/<id>/. */
async function postFilmGraph(graph: ComfyUIPrompt, id: string, d: FilmDeps): Promise<{ promptId: string } | SubmitError> {
  intoFilmFolder(graph, id)
  return postFilmPrompt(graph, d)
}

/**
 * One graph to ComfyUI under the film client id, saving where the graph says; ComfyUI's refusals in words, and a
 * graph it took only part of taken back out. `extra` = ComfyUI's `extra_data` (a render card's `film` tag).
 */
export async function postFilmPrompt(graph: ComfyUIPrompt, d: FilmDeps, extra?: Record<string, unknown>): Promise<{ promptId: string } | SubmitError> {
  // Before the submit, so the first progress and preview frames reach us.
  try { ensureFilmSocket(d.base) } catch { /* progress is a nicety; the job runs without it */ }
  let text: string
  let ok: boolean
  let status = 0
  try {
    const res = await postPrompt(d.base, { prompt: graph, client_id: FILM_CLIENT_ID, ...(extra ? { extra_data: extra } : {}) }, d.fetcher, d.signal)
    text = await res.text()
    ok = res.ok
    status = res.status
  } catch (e) {
    return { error: `ComfyUI is not reachable: ${(e as Error).message}`, status: 502 }
  }
  if (!ok) {
    const missing = missingFiles(nodeErrorsOf(text))
    return missing.length
      ? { error: missingFilesMessage(missing), status: 409, missing }
      : status === 409 ? { error: refusalWords(text), status: 409 } // the GPU guard: a writer server holds the GPU
      : { error: `ComfyUI refused the graph: ${refusalWords(text)}`, status: 502 }
  }
  let answer: { prompt_id?: string; node_errors?: Record<string, NodeError> }
  try { answer = JSON.parse(text) } catch { return { error: `ComfyUI answered: ${text}`, status: 502 } }
  const errs = Object.values(answer.node_errors ?? {})
  if (errs.length) {
    // ComfyUI accepts a graph if ANY output validates and silently drops the rest: take it back out.
    if (answer.prompt_id) {
      await d.fetcher(`${d.base}/queue`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delete: [answer.prompt_id] }),
      }).catch(() => undefined)
    }
    const missing = missingFiles(answer.node_errors)
    if (missing.length) return { error: missingFilesMessage(missing), status: 409, missing }
    const e = errs[0]
    const what = [e.class_type, e.errors?.[0]?.message, e.errors?.[0]?.details].filter(Boolean).join(': ')
    return { error: `ComfyUI rejected part of the graph: ${what}`, status: 422 }
  }
  if (!answer.prompt_id) return { error: `ComfyUI answered: ${text}`, status: 502 }
  return { promptId: answer.prompt_id }
}

async function getJson<T>(d: FilmDeps, p: string): Promise<T> {
  const res = await d.fetcher(`${d.base}${p}`, { cache: 'no-store', signal: AbortSignal.timeout(COMFY_READ_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`ComfyUI ${p} answered ${res.status}`)
  return (await res.json()) as T
}

/** When ComfyUI logged a message of these kinds (ms), from the history entry itself. */
function stamp(entry: HistoryEntry, kinds: string[]): number | undefined {
  const t = entry.status?.messages?.find(([m]) => kinds.includes(m))?.[1]?.timestamp
  return typeof t === 'number' ? t : undefined
}

/**
 * A job from its history entry. Start and end come from ComfyUI's own
 * timestamps, not from when a poll happened to look: Film Studio's time
 * estimates learn from them (spec 5.9), and a 7 s finish job may never be
 * seen running at all.
 */
const fromHistory = (job: FilmJob, entry: HistoryEntry): FilmJob => {
  // A follow-up keeps the first step's start: the job's time is both steps.
  const startedAt = (job.steps?.length ? job.startedAt : undefined) ?? stamp(entry, ['execution_start']) ?? job.startedAt
  const endedAt = stamp(entry, ['execution_success', 'execution_error', 'execution_interrupted']) ?? Date.now()
  // A Cancel in Raccoon, or ComfyUI stopped: not a broken render, so Film Studio can queue the shot again.
  if (entry.status?.messages?.some(([m]) => m === 'execution_interrupted')) {
    return { ...job, status: 'error', error: 'Interrupted in ComfyUI (a Cancel there, or ComfyUI stopped); queue the shot again', startedAt, endedAt }
  }
  const s = renderStatus(entry, false)
  // An edit adds each window's clip to the ones before.
  if (s.status === 'done') return { ...job, status: 'done', files: job.kind === 'edit' ? [...job.files, ...s.files] : s.files, startedAt, endedAt }
  if (s.status === 'error') return { ...job, status: 'error', error: s.error, startedAt, endedAt }
  return { ...job, status: 'running', startedAt: startedAt ?? Date.now(), ...stepStart(job, stamp(entry, ['execution_start'])) }
}

/** A follow-up's own start, for a job with steps behind it. */
const stepStart = (job: FilmJob, at?: number) => (job.steps?.length ? { stepStartedAt: at ?? job.stepStartedAt ?? Date.now() } : {})

/**
 * A job ComfyUI no longer knows (it restarted) whose take is on disk anyway:
 * done, with those files — a finished render must never read "lost" and get
 * thrown away. A file cut short by a crash mid-save would also count; Film
 * Studio's review shows it, which beats deleting a good take.
 */
function fromDisk(job: FilmJob, outputDir: string): FilmJob | null {
  if (!outputDir) return null
  try {
    const files = fs.readdirSync(path.join(outputDir, 'film', job.id)).filter((f) => !f.startsWith('.')).map((f) => `film/${job.id}/${f}`)
    if (!files.length) return null
    if (!job.steps?.length) return { ...job, status: 'done', files, endedAt: Date.now() }
    // A follow-up's folder also holds the first step's picture: only a NEW file means the follow-up saved.
    const fresh = files.filter((f) => !job.files.includes(f))
    if (job.kind === 'edit') {
      return fresh.length
        ? { ...job, status: 'done', files: [...job.files, ...fresh], endedAt: Date.now() }
        : { ...job, status: 'error', error: 'ComfyUI lost a window (was it restarted?); the finished ones are kept', endedAt: Date.now() }
    }
    return fresh.length
      ? { ...job, status: 'done', files: fresh, endedAt: Date.now() }
      : { ...job, status: 'error', error: 'ComfyUI lost the expand step (was it restarted?); the first picture is kept', endedAt: Date.now() }
  } catch {
    return null
  }
}

/**
 * One film job, brought up to date from ComfyUI: its history first; with no
 * history yet, its queue (running / still waiting); in neither, the history once
 * more — a job can finish between the two reads — and only then "lost", which is
 * what a ComfyUI restart leaves (unless its take is on disk). ComfyUI unreachable: the job as last known.
 */
export async function getFilmJob(id: string, d: FilmDeps = filmDeps(), advance = true): Promise<FilmJobView | null> {
  const job = findJob(id)
  if (!job || TERMINAL.has(job.status)) return job
  // Re-opens the progress socket for a job that outlived a Raccoon restart.
  try { ensureFilmSocket(d.base) } catch { /* progress is a nicety */ }
  const historyOf = async () => (await getJson<Record<string, HistoryEntry>>(d, `/history/${encodeURIComponent(job.promptId)}`))[job.promptId]
  let fresh: FilmJob
  try {
    let entry = await historyOf()
    if (entry) {
      fresh = fromHistory(job, entry)
    } else {
      const q = await getJson<{ queue_running?: unknown[][]; queue_pending?: unknown[][] }>(d, '/queue')
      const holds = (list?: unknown[][]) => (list ?? []).some((item) => item[1] === job.promptId)
      if (holds(q.queue_running)) fresh = { ...job, status: 'running', startedAt: job.startedAt ?? Date.now(), ...stepStart(job) }
      else if (holds(q.queue_pending)) fresh = job
      else if ((entry = await historyOf())) fresh = fromHistory(job, entry)
      else fresh = fromDisk(job, d.outputDir) ?? { ...job, status: 'error', error: 'ComfyUI lost this job (was it restarted?)', endedAt: Date.now() }
    }
  } catch {
    return job
  }
  if (advance && fresh.next && (fresh.status === 'done' || faceAnswered(fresh))) {
    // ponytail: in-process guard (Raccoon is one Node process); a second poll meanwhile reads the job as it was,
    // with the first step's picture listed: a cancel landing now stores that, so Film Studio's DELETE cannot lose it.
    if (following.has(job.id)) return { ...job, files: fresh.files }
    following.add(job.id)
    try {
      // A poll that read ComfyUI before another one's follow-up was stored must not build that step again (its
      // window's source may be loading in ComfyUI right now).
      const now = findJob(job.id)
      if (!now || now.status !== job.status || now.promptId !== job.promptId) return now
      fresh = await followUp(fresh, d)
      const stored = updateJob(job, fresh)
      // A cancel, a delete or another poll's follow-up landed while this one was being submitted: take its prompt back out.
      if (fresh.status === 'queued' && stored?.promptId !== fresh.promptId) await stopPrompt(d, fresh.promptId, true)
      return stored
    } finally {
      following.delete(job.id)
    }
  }
  const stored = fresh === job ? job : updateJob(job, fresh)
  if (!stored) return null
  const progress = stored.status === 'running' ? filmProgress(stored.promptId) : undefined
  return progress ? { ...stored, progress } : stored
}

/** Jobs whose follow-up is being submitted right now; on globalThis, so the job routes' separate bundles share it. */
const g = globalThis as { filmFollowing?: Set<string> }
const following = (g.filmFollowing ??= new Set<string>())

// A job's next step (an edit's next window) goes on as soon as ComfyUI is done with this one, not at Film Studio's
// next poll: a run must not stall while no Film Studio page is asking.
setFilmPromptEnd((promptId) => {
  const job = readJobs().find((j) => j.promptId === promptId && j.next && !TERMINAL.has(j.status))
  if (job) void getFilmJob(job.id).catch(() => undefined)
})

/**
 * Swap person's face check failed or found no face: the edit renders anyway, unswapped, as Edit Video does, and the
 * job's `warning` says so. Not after
 * an interrupt (a Cancel in Raccoon's queue), which stops the job.
 */
const faceAnswered = (job: FilmJob) =>
  job.status === 'error' && job.next?.task === 'edit' && !!job.next.face && !job.error?.startsWith('Interrupted')

/** The face check's crop (the swap reads the person's own picture): only a leftover in ComfyUI's input. */
function removeFaceCrop(jobId: string) {
  const crop = clipPath('input', '', `${faceCheckPrefix(jobId)}_0.png`)
  if (crop) fs.rmSync(crop, { force: true })
}

/**
 * An edit's next step under the same id: after the face check, the first window, with the face swap only if the
 * check found a face; after a window, the next one, carrying the finished window. Failing → error, with the
 * finished windows still listed and on disk.
 */
async function editStep(job: FilmJob, d: FilmDeps): Promise<FilmJob> {
  const { next, ...rest } = job
  const f = next as FilmEditFollowUp
  const fail = (why: string): FilmJob => ({ ...rest, status: 'error', error: `Window ${f.at + 1} could not start: ${why}` })
  let step: FilmEditFollowUp
  if (f.face) {
    delete rest.error
    const { face, ...plain } = f
    step = { ...plain, params: { ...f.params, ...(job.status === 'done' ? { editFaceChecked: face } : {}) } }
    if (job.status !== 'done') {
      rest.warning = unswapped(isNoFaceError(new Error(job.error)) ? 'no face was found in the picture of the person' : `the face check failed (${job.error})`)
    }
    removeFaceCrop(job.id)
  } else {
    // Window i's clip is the i-th: one missing would carry the wrong window and shift every later one.
    const clips = job.files.filter(isClipFile)
    if (clips.length !== f.at) return fail(`window ${clips.length + 1} saved no clip`)
    step = { ...f, carry: { clip: clips[f.at - 1], source: f.sources[f.at - 1] } }
  }
  try {
    const w = await buildWindow(job.id, step, d.base)
    if ('error' in w) return fail(w.error)
    // Deleted while its window was being made: the window's folder goes too.
    if (!findJob(job.id)) {
      if (d.outputDir) fs.rmSync(path.join(d.outputDir, 'film', job.id), { recursive: true, force: true })
      return fail('the edit was deleted')
    }
    const r = await postFilmGraph(w.graph, job.id, d)
    if ('error' in r) return fail(r.error)
    delete rest.endedAt
    delete rest.stepStartedAt
    return { ...rest, status: 'queued', promptId: r.promptId, steps: [...(job.steps ?? []), job.promptId], ...(w.next ? { next: w.next } : {}) }
  } catch (e) {
    return fail((e as Error).message)
  }
}

/**
 * Submit a done job's follow-up under the same id (same folder): expand its
 * first picture to the film's shape with plan 1B's expand rules. The job is
 * queued again and done only after it. Failing → error, with the first
 * picture still listed and on disk: nothing is lost.
 */
async function followUp(job: FilmJob, d: FilmDeps): Promise<FilmJob> {
  if (job.next?.task === 'edit') return editStep(job, d)
  const { next, ...rest } = job
  const fail = (why: string): FilmJob => ({ ...rest, status: 'error', error: `The expand step could not start: ${why}` })
  const file = job.files[0]
  if (!next || !file) return fail('the first step saved no picture')
  try {
    const sourceSize = await pngSize(d, file)
    if (!sourceSize) return fail('could not read the picture size')
    const plan = filmImagePlan(
      { task: 'expand', source: file, seed: next.seed, aspect: next.aspect, model: next.engine, ...(next.prompt ? { prompt: next.prompt } : {}) },
      { vramGb: null, installed: await readInstalled(d.base, d.fetcher), sourceSize },
    )
    if ('error' in plan) return fail(plan.error)
    const graph = getWorkflow(plan.engine)!.buildPrompt(plan.params)
    // Read before the submit: posting puts the graph into the job's folder, the model files stay as they are.
    const expand = { engine: plan.engine, aspect: next.aspect, seed: next.seed, models: loaderFiles(graph) }
    const r = await postFilmGraph(graph, job.id, d)
    if ('error' in r) return fail(r.error)
    delete rest.endedAt
    // The recipe names both steps: what made the first picture, then what expanded it to the film's shape.
    return { ...rest, recipe: { ...rest.recipe, expand }, status: 'queued', promptId: r.promptId, steps: [...(job.steps ?? []), job.promptId] }
  } catch (e) {
    return fail((e as Error).message)
  }
}

/**
 * A film output's size from its PNG header, through ComfyUI's /view with the
 * read timeout: a ComfyUI that never answers fails the follow-up rather than
 * leaving the job stuck (SaveImage always writes PNG).
 */
async function pngSize(d: FilmDeps, file: string): Promise<{ width: number; height: number } | null> {
  const cut = file.lastIndexOf('/')
  const res = await d.fetcher(`${d.base}/view?${new URLSearchParams({ filename: file.slice(cut + 1), subfolder: file.slice(0, cut), type: 'output' })}`,
    { cache: 'no-store', signal: AbortSignal.timeout(COMFY_READ_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`ComfyUI could not serve ${file} (${res.status})`)
  const png = Buffer.from(await res.arrayBuffer())
  return png.toString('ascii', 12, 16) === 'IHDR' ? { width: png.readUInt32BE(16), height: png.readUInt32BE(20) } : null
}

/** A film picture's size, read with ffprobe through ComfyUI's /view (an upload from input/, a film output from output/). Null when unreadable. */
export async function pictureSize(base: string, file: string): Promise<{ width: number; height: number } | null> {
  const cut = file.lastIndexOf('/')
  const type = isFilmOutput(file) ? 'output' : 'input'
  // ffprobe on a ComfyUI that never answers would wait for ever: it is stopped after the read timeout (a picture, a few MB).
  const timed = (bin: string, args: string[]) => execFileAsync(bin, args, { timeout: 3 * COMFY_READ_TIMEOUT_MS })
  const p = await probeMedia(`${base}/view?${new URLSearchParams({ filename: file.slice(cut + 1), subfolder: file.slice(0, cut), type })}`, timed)
  return p.width && p.height ? { width: p.width, height: p.height } : null
}

/** Take a prompt out of ComfyUI's queue (when waiting) and interrupt it BY ITS ID, so no other render is hit. */
async function stopPrompt(d: FilmDeps, promptId: string, queued: boolean): Promise<void> {
  const post = (p: string, body: unknown) => d.fetcher(`${d.base}${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(COMFY_READ_TIMEOUT_MS),
  }).catch(() => undefined) // unreachable: nothing left to stop there
  if (queued) await post('/queue', { delete: [promptId] })
  await post('/interrupt', { prompt_id: promptId })
}

/**
 * Stop a film job. A waiting one is taken out of the queue, and every one is
 * interrupted BY ITS PROMPT ID (ComfyUI then interrupts only if that prompt is the
 * one running, so a patron's own render is never hit). Cancelled even when
 * ComfyUI cannot be reached, so Film Studio is never stuck on it.
 */
export async function cancelFilmJob(id: string, d: FilmDeps = filmDeps()): Promise<FilmJob | null> {
  // Brought up to date without starting its next step: a cancel never waits for a window to be made.
  const job = await getFilmJob(id, d, false)
  if (!job) return null
  // A finished step with one still to run: nothing to stop in ComfyUI, the next step never starts.
  if (job.next && (job.status === 'done' || faceAnswered(job))) {
    const prev: FilmJobView = { ...job }
    delete prev.progress
    const ended: FilmJob = { ...prev, status: 'cancelled', endedAt: Date.now() }
    delete ended.next
    return updateJob(prev, ended)
  }
  if (TERMINAL.has(job.status)) return job
  // Both, whatever the status read said: a queued job may have started since. Each is a
  // no-op when it does not apply (a targeted interrupt stops this prompt only if it runs).
  await stopPrompt(d, job.promptId, job.status === 'queued')
  const prev: FilmJobView = { ...job }
  delete prev.progress // live state, never stored
  return updateJob(prev, { ...prev, status: 'cancelled', endedAt: Date.now() })
}

/** Cancel if active, remove output/film/<id>/ and forget the job. False for an unknown id. */
export async function deleteFilmJob(id: string, d: FilmDeps = filmDeps()): Promise<boolean> {
  const job = findJob(id)
  if (!job) return false
  if (!TERMINAL.has(job.status)) await cancelFilmJob(id, d)
  // job.id, not the caller's string: only an id this module minted reaches the disk.
  if (d.outputDir) fs.rmSync(path.join(d.outputDir, 'film', job.id), { recursive: true, force: true })
  if (job.kind === 'edit') removeFaceCrop(job.id) // cancelled during its face check
  writeJson(FILE, readJobs().filter((j) => j.id !== job.id))
  return true
}
