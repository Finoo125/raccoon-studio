import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'child_process'
import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { LoudnessTarget, MovieProject } from '@/types/movie'
import { clipNeeds, projectNeeds, specKey, type DeriveSpec, type DerivedFiles } from '@/lib/video-edit/derive-spec'
import { ensureDerived, readyDerived } from '@/lib/video-edit/derive'
import { buildPlan } from '@/lib/video-edit/plan'
import { buildExportArgs, buildLoudnessArgs, commandLineProblem, exportProblem, relativeInputs } from '@/lib/video-edit/ffmpeg-args'
import { exportErrorMessage } from '@/lib/video-edit/export-errors'
import { comfyReachable } from '@/lib/video-edit/comfy-video'
import { parseLoudnorm, type LoudnormStats } from '@/lib/video-edit/loudness'
import { gradeMasks, gradeTables } from '@/lib/video-edit/grade-files'
import { EXPORT_EXT, exportSize, type VideoEncoder } from '@/lib/video-edit/export-presets'
import { exportPath } from '@/lib/video-edit/export-path'
import type { ExportRequest } from '@/lib/video-edit/export-request'
import { ffmpegCaps } from '@/lib/video-edit/ffmpeg-caps'
import { clipRoot } from '@/lib/video/clip-root'
import { outputRelative } from '@/lib/video-edit/film-messages'
import { ffmpegBin, friendlyFfmpegError } from './ffmpeg-bin'
import { PROJECTS_DIR, projectDir } from './projects'
import { writeTitleFiles } from './title-files'
import { FINISH_FOLDER, finishInComfy } from './export-finish'
import { probeMedia } from './ffprobe'

export interface ExportJob {
  projectId: string
  status: 'running' | 'done' | 'error' | 'cancelled'
  progress: number
  outputPath: string
  encoder: VideoEncoder
  error?: string
  startedAt: string
  /** Even loudness: what the export reached (lufs null = the mix was too quiet to even out, so it was left alone). */
  loudness?: { target: LoudnessTarget; lufs: number | null; dynamic: boolean }
  /** What the job does before it renders (making the made files it needs); absent once it renders. */
  stage?: string
  /** A failed export: ffmpeg's last lines, shown behind the dialog's Details. */
  detail?: string
  /** A finished export under ComfyUI's output folder, as the Film API names it (Film Studio's frame posts it). */
  outputRel?: string
  /** The film's length in seconds, once known (Film Studio's toast shows it). */
  durationSec?: number
}

interface Running { job: ExportJob; proc: ChildProcess | null; finishing?: AbortController; staging?: string[]; endedAt?: number; asked?: string }

/**
 * The graph in a file (`-filter_complex_script`): a graded clip adds ~1,400 characters and a ducked song's volume line
 * as many again, and Windows refuses a command line over 32,767 (ENAMETOOLONG) from about 23 graded clips.
 * ponytail: -filter_complex_script is deprecated in ffmpeg 7+ (it warns); -/filter_complex once every install has 7+.
 */
function graphInFile(args: string[], file: string): string[] {
  const at = args.indexOf('-filter_complex')
  if (at < 0) return args
  fs.writeFileSync(file, args[at + 1])
  return [...args.slice(0, at), '-filter_complex_script', file, ...args.slice(at + 2)]
}

/** Run ffmpeg and hand back its stderr (the loudness pass prints its measurement there). */
function stderrOf(bin: string, args: string[], onSpawn: (p: ChildProcess) => void): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, relativeInputs(args, PROJECTS_DIR), { cwd: PROJECTS_DIR, windowsHide: true })
    onSpawn(p)
    let stderr = ''
    p.stderr.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-8000) })
    p.on('error', reject)
    p.on('close', (code) => resolve({ code, stderr }))
  })
}

// Survives Next dev hot-reloads
const jobs: Map<string, Running> =
  ((globalThis as unknown as { __videoExportJobs?: Map<string, Running> }).__videoExportJobs ??= new Map())

/** Gallery file names picked by running exports: a second export of the same name, started before the first finishes, takes the next number. */
const reserved: Set<string> =
  ((globalThis as unknown as { __videoExportNames?: Set<string> }).__videoExportNames ??= new Set())

const STAGING_MAX_AGE_MS = 24 * 3600_000

/**
 * Remove what exports left in the staging folder (`FINISH_FOLDER`: a crash, a killed server, ComfyUI's own copies)
 * once it is a day old; `keep` holds the running exports' files.
 */
export function sweepStaging(root: string, now: number, keep: Set<string>): void {
  const dir = path.join(root, FINISH_FOLDER)
  let names: string[]
  try { names = fs.readdirSync(dir) } catch { return }
  for (const name of names) {
    const file = path.join(dir, name)
    try {
      if (keep.has(file) || now - fs.statSync(file).mtimeMs < STAGING_MAX_AGE_MS) continue
      fs.rmSync(file, { force: true, recursive: true })
    } catch { /* in use or gone: the next export tries again */ }
  }
}

/** A finished job is kept this long after it was first seen finished (the dialog polls every second), then dropped. */
const KEEP_ENDED_MS = 10 * 60_000

function pruneJobs(now = Date.now()) {
  for (const [id, r] of jobs) {
    if (r.job.status === 'running') continue
    r.endedAt ??= now
    if (now - r.endedAt > KEEP_ENDED_MS) jobs.delete(id)
  }
}

export function getExportJob(projectId: string, now = Date.now()): ExportJob | null {
  pruneJobs(now)
  return jobs.get(projectId)?.job ?? null
}

/** Stop a running export and remove its half-written file. */
export function cancelExport(projectId: string): boolean {
  const r = jobs.get(projectId)
  if (!r || r.job.status !== 'running') return false
  r.job.status = 'cancelled'
  r.proc?.kill()
  r.finishing?.abort()
  return true
}


/**
 * The project with each video's sound as its file has it now: a take made again under its name may have gained or lost
 * its sound since it was added, and a graph that reads a missing sound fails the whole export (minors round, review
 * #16). A file that cannot be read keeps what the project says (the export names it if it is really gone).
 */
export async function soundAsOnDisk(project: MovieProject, probe: (file: string) => Promise<{ hasAudio: boolean }> = probeMedia): Promise<MovieProject> {
  const assets = [...project.assets]
  const videos = assets.map((a, i) => [a, i] as const).filter(([a]) => a.kind === 'video' && !a.offline)
  for (let k = 0; k < videos.length; k += 8) {
    await Promise.all(videos.slice(k, k + 8).map(async ([a, i]) => {
      const hasAudio = await probe(a.path).then((p) => p.hasAudio, () => a.hasAudio)
      if (hasAudio !== a.hasAudio) assets[i] = { ...a, hasAudio }
    }))
  }
  return { ...project, assets }
}

/**
 * Render the project with one ffmpeg call into the Gallery's Video Editing folder. NVENC when this ffmpeg has it;
 * if NVENC fails before the first frame (no NVIDIA card, an old driver), the same export reruns on x264.
 * Throws a user-facing message (missing clips, an empty timeline, an unknown output folder).
 */
export async function startExport(project: MovieProject, req: ExportRequest): Promise<ExportJob> {
  pruneJobs()
  const existing = jobs.get(project.id)
  const asked = JSON.stringify(req)
  if (existing?.job.status === 'running') {
    // The same export asked twice (a double click, another tab) is the one running; other settings are not it.
    if (existing.asked === asked) return existing.job
    throw new Error('This project is already exporting with other settings. Cancel that export first.')
  }
  // The job exists before the first await (long-film round): a second start (a double click, another tab) finds it
  // instead of starting a second render the first could no longer be cancelled from.
  const job: ExportJob = {
    projectId: project.id, status: 'running', progress: 0, outputPath: '', encoder: 'libx264',
    startedAt: new Date().toISOString(), stage: 'Preparing…',
  }
  const running: Running = { job, proc: null, asked }
  jobs.set(project.id, running)
  try {
    project = await soundAsOnDisk(project)
    // What would stop the export later is checked before any work starts (making files can take minutes).
    const problem = exportProblem(buildPlan(project))
    if (problem) throw new Error(problem)
    if ((req.fps === 36 || req.finish?.upscale) && !(await comfyReachable())) {
      throw new Error('ComfyUI is not running. Start it for Smoother motion or Upscale, or turn them off.')
    }
  } catch (err) {
    // Refused before any work: no job, the request answers the message. Only its own: a cancel during the wait above
    // let a newer export take the slot.
    if (jobs.get(project.id) === running) jobs.delete(project.id)
    throw err
  }

  // Made files (spec §4.6) at the export's fps. All on disk: render now. Else the job starts at once, makes them (RIFE
  // can take a minute on ComfyUI) and then renders, so the request never waits for them.
  const needs = projectNeeds(project, passFps(req))
  const ready = readyDerived(needs)
  if (needs.every((n) => ready[specKey(n)])) return render(project, req, ready, running)
  job.stage = 'Making stabilised and slow-motion clips…'
  void (async () => {
    const files: DerivedFiles = { ...ready }
    for (const n of needs) {
      if (job.status !== 'running') return // cancelled
      if (files[specKey(n)]) continue
      try {
        files[specKey(n)] = await ensureDerived(n)
      } catch (err) {
        if (job.status === 'running') Object.assign(job, { status: 'error', error: `${clipNameOf(project, n, req.fps)}: ${err instanceof Error ? err.message : String(err)}` })
        return
      }
    }
    if (job.status !== 'running') return
    await render(project, req, files, running)
  })()
  return job
}

/** The clip a made file belongs to, by its name (for an error). */
function clipNameOf(project: MovieProject, spec: DeriveSpec, fps: number): string {
  const key = specKey(spec)
  for (const c of project.tracks.find((t) => t.kind === 'video')?.clips ?? []) {
    const a = project.assets.find((x) => x.id === c.assetId)
    if (!a) continue
    const { picture, sound } = clipNeeds(c, a, fps)
    if ((picture && specKey(picture) === key) || (sound && specKey(sound) === key)) return a.filename.replace(/\.[^.]+$/, '')
  }
  return 'A clip'
}

/** The ffmpeg pass's frame rate: Smoother motion (36) renders 24 and RIFE makes 36 on ComfyUI. */
const passFps = (req: ExportRequest): 24 | 30 => (req.fps === 36 ? 24 : req.fps)

/**
 * Render into the job `startExport` registered; a cancel that landed while render prepared stays cancelled. Never
 * throws: anything that fails while it prepares ends the job in an error (long-film round), so no job stays "running".
 */
async function render(project: MovieProject, req: ExportRequest, derived: DerivedFiles, running: Running): Promise<ExportJob> {
  const { job } = running
  const cleanups: (() => void)[] = []
  try {
    await renderJob(project, req, derived, running, cleanups)
  } catch (err) {
    if (job.status === 'running') Object.assign(job, { status: 'error', error: err instanceof Error ? err.message : String(err) })
    delete job.stage
    for (const c of cleanups) { try { c() } catch { /* best effort */ } }
  }
  return job
}

async function renderJob(project: MovieProject, req: ExportRequest, derived: DerivedFiles, running: Running, cleanups: (() => void)[]): Promise<void> {
  const { job } = running
  const root = clipRoot('output')
  if (!root) throw new Error('ComfyUI’s output folder is not known, so there is nowhere to save the video')
  const { width, height } = exportSize(project.settings.shape, req.height)
  const plan = buildPlan(project, { width, height, fps: passFps(req) }, derived)
  // Every export is written into a staging folder of its own (inside ComfyUI's output, outside the Gallery's) and moved
  // to `outputPath` only when it is finished, so the Gallery never lists a half-written video. Smoother motion and
  // Upscale run on ComfyUI between the two.
  const post = { rife: req.fps === 36, upscale: !!req.finish?.upscale, sharpen: !!req.finish?.sharpen, grain: !!req.finish?.grain }
  const comfy = post.rife || post.upscale
  const stagingId = randomUUID()
  const passPath = path.join(root, FINISH_FOLDER, `${stagingId}.${comfy ? 'mp4' : EXPORT_EXT[req.format]}`)
  const finishedPath = path.join(root, FINISH_FOLDER, `${stagingId}-finished.mp4`)
  // On ComfyUI, sharpen and grain follow RIFE and the upscale (graining first makes RIFE smear the noise, an upscale
  // blows it up), in the last encode, and the pass is made at top quality. Else they run in the pass.
  const inPass = comfy ? { quality: 100 } : req.finish ? { finish: { sharpen: req.finish.sharpen, grain: req.finish.grain } } : {}
  const caps = await ffmpegCaps()
  const firstEncoder: VideoEncoder = req.format === 'mp4' && caps.nvenc ? 'h264_nvenc' : 'libx264'
  // Throws for missing clips or an empty timeline before anything starts.
  const tables = await gradeTables(plan, projectDir(project.id))
  const masks = await gradeMasks(plan)
  buildExportArgs(plan, { format: req.format, quality: req.quality, encoder: firstEncoder, tables, masks, ...inPass }, passPath)

  if (job.status !== 'running') return
  sweepStaging(root, Date.now(), new Set([...jobs.values()].flatMap((r) => (r.job.status === 'running' ? r.staging ?? [] : []))))
  // The Gallery name, held until the job ends (any way).
  const pick = () => {
    const p = exportPath(root, project.name, EXPORT_EXT[req.format], new Date(), (f) => fs.existsSync(f) || reserved.has(f))
    reserved.add(p)
    return p
  }
  Object.assign(job, { outputPath: pick(), encoder: firstEncoder, startedAt: new Date().toISOString() })
  delete job.stage
  running.staging = [passPath, finishedPath]
  cleanups.push(() => reserved.delete(job.outputPath))
  fs.mkdirSync(path.dirname(job.outputPath), { recursive: true })
  fs.mkdirSync(path.dirname(passPath), { recursive: true })
  /**
   * Move the finished file into the Gallery folder: a name taken meanwhile (another program) gets the next number. A
   * rename the system refuses (the Gallery folder on another drive, a file held by a scanner) is a copy instead; if that
   * fails too, the finished file stays where it is and the error says where (the staging sweep keeps it a day).
   */
  const place = (file: string) => {
    if (fs.existsSync(job.outputPath)) {
      reserved.delete(job.outputPath)
      job.outputPath = pick()
    }
    fs.mkdirSync(path.dirname(job.outputPath), { recursive: true }) // a name picked after midnight is in a new folder
    try {
      fs.renameSync(file, job.outputPath)
    } catch {
      try {
        fs.copyFileSync(file, job.outputPath)
        fs.rmSync(file, { force: true })
      } catch (err) {
        fs.rmSync(job.outputPath, { force: true })
        throw new Error(`The finished video could not be moved into the Gallery (${(err as NodeJS.ErrnoException).code ?? 'error'}). It is kept for a day at ${file}`)
      }
    }
  }

  const bin = ffmpegBin()
  let loudness: { target: number; stats: LoudnormStats } | undefined
  const target = project.sound?.loudness
  const pass1 = target && req.format !== 'gif' ? buildLoudnessArgs(plan) : null
  // No sound to measure (all muted, pictures only): it says so instead of nothing.
  if (target && req.format !== 'gif' && !pass1) job.loudness = { target, lufs: null, dynamic: false }
  const graphFile = path.join(os.tmpdir(), `raccoon-export-${randomUUID()}.txt`)
  // The titles the browser drew at this size (spec §4.3), as files for ffmpeg, removed with the graph.
  cleanups.push(() => fs.rmSync(graphFile, { force: true }))
  const { titles, remove: removeTitles } = writeTitleFiles(req.titles)
  cleanups.push(removeTitles)
  /** End the job (a cancel has set its status already): its temporary files go, its Gallery name is free again. */
  const finish = (status: ExportJob['status'], error?: string, detail?: string) => {
    job.status = status
    if (status === 'done') {
      const rel = outputRelative(job.outputPath, clipRoot('output'))
      if (rel) job.outputRel = rel
    }
    if (error) job.error = error
    if (detail) job.detail = detail
    delete job.stage
    fs.rmSync(graphFile, { force: true })
    removeTitles()
    reserved.delete(job.outputPath)
  }
  /** ffmpeg's output as a plain message, its last lines kept for the dialog's Details. */
  const failed = (stderr: string) => {
    const { message, detail } = exportErrorMessage(stderr)
    finish('error', message, detail)
  }
  const run = (encoder: VideoEncoder) => {
    job.encoder = encoder
    const built = buildExportArgs(plan, { format: req.format, quality: req.quality, encoder, tables, masks, loudness, titles, ...inPass }, passPath)
    const { durationSec } = built
    job.durationSec = durationSec
    // Started in the projects folder with the film's own files named relative to it (long-film round): 120 takes and
    // their sound fit Windows' command line; past it, a plain refusal instead of ENAMETOOLONG.
    const args = relativeInputs(['-nostats', '-progress', 'pipe:1', ...graphInFile(built.args, graphFile)], PROJECTS_DIR)
    const tooLong = commandLineProblem(bin, args, plan.video.length)
    if (tooLong) return finish('error', tooLong)
    let proc: ChildProcessWithoutNullStreams
    try {
      proc = spawn(bin, args, { cwd: PROJECTS_DIR, windowsHide: true })
    } catch (err) {
      finish('error', friendlyFfmpegError(err, bin))
      return
    }
    running.proc = proc
    let stderrTail = ''
    proc.stderr.on('data', (d: Buffer) => { stderrTail = (stderrTail + d.toString()).slice(-8000) })
    proc.stdout.on('data', (d: Buffer) => {
      for (const m of d.toString().matchAll(/out_time_us=(\d+)/g)) {
        job.progress = Math.min(1, Number(m[1]) / 1e6 / durationSec)
      }
    })
    proc.on('error', (err) => finish('error', friendlyFfmpegError(err, bin)))
    proc.on('close', (code) => {
      if (job.status === 'cancelled') {
        fs.rmSync(passPath, { force: true })
        return finish('cancelled')
      }
      if (job.status === 'error') return
      if (code === 0) {
        job.progress = 1
        if (loudness && target) {
          // Pass 2 prints what it reached and whether it had to level dynamically to stay under the peak limit.
          const out = parseLoudnorm(stderrTail)
          job.loudness = { target, lufs: out?.output_i ?? null, dynamic: out?.normalization_type === 'dynamic' }
        }
        if (!comfy) {
          try {
            place(passPath)
          } catch (err) {
            return finish('error', err instanceof Error ? err.message : String(err)) // the finished file is kept
          }
          return finish('done')
        }
        // Finishing on ComfyUI (spec §7 Export); a cancel aborts it, and nothing half-made is left behind.
        const abort = new AbortController()
        running.finishing = abort
        running.proc = null
        const what = post.rife && post.upscale ? 'Smoother motion and upscale' : post.rife ? 'Smoother motion' : 'Upscale'
        job.stage = `${what} on ComfyUI…`
        // A long export is finished in parts: the stage names the part and the bar fills over them (part 7 review).
        const onPart = (i: number, n: number) => { job.stage = `${what} on ComfyUI, part ${i} of ${n}…`; job.progress = (i - 1) / n }
        finishInComfy(passPath, post, finishedPath, abort.signal, {
          quality: req.quality, encoder: job.encoder, passFps: passFps(req), onPart,
          onEncode: () => { job.stage = 'Saving the finished video…'; job.progress = 1 },
        }).then(() => {
          // A cancel that landed after ComfyUI had finished (while its result was copied) still cancels.
          if (job.status !== 'running') throw new Error('cancelled')
          try {
            place(finishedPath)
          } catch (err) {
            return finish('error', err instanceof Error ? err.message : String(err)) // the finished file is kept
          }
          finish('done')
        }).catch((err) => {
          fs.rmSync(finishedPath, { force: true })
          if (job.status === 'running') finish('error', err instanceof Error ? err.message : String(err))
          else finish(job.status)
        }).finally(() => fs.rmSync(passPath, { force: true }))
      } else if (encoder === 'h264_nvenc' && job.progress === 0) {
        run('libx264')
      } else {
        failed(stderrTail)
        fs.rmSync(passPath, { force: true })
      }
    })
  }
  // Even loudness, pass 1, inside the job (the dialog shows it as a stage): measure the mix (sound only, ~1 s). A
  // silent mix measures -inf and is left as it is.
  void (async () => {
   try {
    if (target && pass1) {
      job.stage = 'Measuring loudness…'
      const pass1File = path.join(os.tmpdir(), `raccoon-loudness-${randomUUID()}.txt`)
      try {
        const { code, stderr } = await stderrOf(bin, graphInFile(pass1, pass1File), (p) => { running.proc = p })
        if (job.status !== 'running') return finish(job.status)
        if (code !== 0) return failed(stderr)
        const stats = parseLoudnorm(stderr)
        if (stats) loudness = { target: plan.sound.loudnessLufs!, stats }
        else job.loudness = { target, lufs: null, dynamic: false }
      } catch (err) {
        return finish('error', friendlyFfmpegError(err, bin))
      } finally {
        fs.rmSync(pass1File, { force: true })
      }
      delete job.stage
    }
    run(firstEncoder)
   } catch (err) {
    // Anything else that fails before ffmpeg runs (the export's arguments): the job ends, never stays running.
    if (job.status === 'running') finish('error', err instanceof Error ? err.message : String(err))
   }
  })()
}
