import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { EventEmitter } from 'events'
import type { MovieProject } from '@/types/movie'
import { defaultGrade } from '@/lib/video-edit/grade'
import { relayoutVideo } from '@/lib/video-edit/timeline'
import { crfFor } from '@/lib/video-edit/export-presets'

const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'export-job-'))
const spawned: string[][] = []
/** The folder each ffmpeg was started in. */
const spawnedIn: (string | undefined)[] = []
const graphs: string[] = []
/** Every spawned ffmpeg, so a test can end one by hand (`close`). */
const procs: EventEmitter[] = []
let spawnThrows: Error | null = null
/** When set, each spawned ffmpeg writes this to stderr and exits with this code (the loudness pass waits for it). */
let finishWith: { stderr: string; code: number } | null = null

vi.mock('child_process', async (real) => ({
  ...(await real<typeof import('child_process')>()),
  spawn: (_bin: string, args: string[], opts?: { cwd?: string }) => {
    if (spawnThrows) throw spawnThrows
    spawned.push(args)
    spawnedIn.push(opts?.cwd)
    // The graph is written to a file just before ffmpeg starts and removed when it ends: read it now.
    const script = args.indexOf('-filter_complex_script')
    graphs.push(script >= 0 ? fs.readFileSync(args[script + 1], 'utf8') : '')
    const proc = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true })
    procs.push(proc)
    const f = finishWith
    // A pass that succeeds writes its output file, as ffmpeg would (the loudness pass writes to `-`).
    const out = args[args.length - 1]
    if (f) setTimeout(() => { if (f.code === 0 && out !== '-') fs.writeFileSync(out, 'video'); proc.stderr.emit('data', Buffer.from(f.stderr)); proc.emit('close', f.code) }, 0)
    return proc
  },
}))
vi.mock('@/lib/video/clip-root', () => ({ clipRoot: () => OUT }))
// The clips here are not real files: the sound check before an export (soundAsOnDisk, tested below) keeps what they say.
vi.mock('./ffprobe', async (real) => ({ ...(await real<typeof import('./ffprobe')>()), probeMedia: async () => { throw new Error('not a real file') } }))
/** Whether ComfyUI answers (finishing asks before anything runs). */
let comfyUp = true
/** Held while a test needs the ComfyUI check to wait. */
let comfyGate: Promise<void> = Promise.resolve()
vi.mock('@/lib/video-edit/comfy-video', () => ({ comfyReachable: async () => { await comfyGate; return comfyUp } }))
/** How many made files the export asked for. */
let ensured = 0
/** Held while a test needs the export to wait inside render (after its made files). */
let capsGate: Promise<void> = Promise.resolve()
vi.mock('@/lib/video-edit/ffmpeg-caps', () => ({ ffmpegCaps: async () => { await capsGate; return { nvenc: false } } }))
/** When set, readyDerived says nothing is made yet (the job makes them, then renders). */
let noneReady = false
/** Made files (part 4): each one is ready when named here, every other one fails as a missing stabiliser would. */
const madeFiles = new Map<string, string>()
vi.mock('@/lib/video-edit/derive', async () => {
  const { specKey } = await import('@/lib/video-edit/derive-spec')
  return {
    ensureDerived: async (spec: { kind: string }) => { ensured++; const f = madeFiles.get(spec.kind); if (!f) throw new Error('This ffmpeg cannot stabilise'); return f },
    readyDerived: (specs: { kind: string }[]) => Object.fromEntries(specs.filter((s) => !noneReady && madeFiles.has(s.kind)).map((s) => [specKey(s as never), madeFiles.get(s.kind)])),
  }
})

/** Finishing on ComfyUI (part 5): recorded, done when `finishGate` resolves. */
const finished: { pass: string; post: unknown; out: string; aborted: () => boolean }[] = []
let finishGate: Promise<void> = Promise.resolve()
/** ComfyUI already finished when the cancel lands: the copy goes on and resolves (part 6). */
let ignoreAbort = false
vi.mock('./export-finish', () => ({
  FINISH_FOLDER: 'video-editing-finish',
  finishInComfy: async (pass: string, post: unknown, out: string, signal: AbortSignal) => {
    finished.push({ pass, post, out, aborted: () => signal.aborted })
    await finishGate
    if (signal.aborted && !ignoreAbort) throw new Error('Smoother motion was cancelled')
    fs.writeFileSync(out, 'finished')
  },
}))

/** When set, writing the titles' files throws (a full disk while the export prepares). */
let titlesThrow = false
vi.mock('./title-files', async (real) => {
  const actual = await real<typeof import('./title-files')>()
  return { ...actual, writeTitleFiles: (t: never) => { if (titlesThrow) throw new Error('ENOSPC: no space left on device'); return actual.writeTitleFiles(t) } }
})

const { startExport, getExportJob, cancelExport, sweepStaging, soundAsOnDisk } = await import('./export-job')

/** n clips of one 800×544 file, each graded with clarity and vignette (spatial filters, so a long chain per clip). */
function project(n: number, id: string): MovieProject {
  const grade = { ...defaultGrade(), adjustments: { ...defaultGrade().adjustments, clarity: 40, vignette: 30, sharpness: 20 } }
  return relayoutVideo({
    version: 2, id, name: 'Long film', createdAt: '', modifiedAt: '',
    settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
    assets: [{ id: 'a', kind: 'video', source: 'imported', path: path.join(OUT, 'c.mp4'), filename: 'c.mp4', durationSec: 4, width: 800, height: 544, hasAudio: false }],
    tracks: [{ id: 'v', kind: 'video', clips: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, assetId: 'a', startSec: 0, inSec: 0, outSec: 2, volume: 1, grade })) }],
  })
}
const req = { presetId: 'custom', format: 'mp4' as const, quality: 50, height: 720 as const, fps: 24 as const, download: false } as never

describe('startExport', () => {
  afterEach(() => { spawned.length = 0; spawnThrows = null; finishWith = null })

  it('puts the filter graph in a file, so 40 graded clips stay under Windows’ 32,767-character command line', async () => {
    const job = await startExport(project(40, 'p40'), req)
    const args = spawned[0]
    // What is left is one input per clip (~200 characters each here): room for ~150 clips.
    expect(args.join(' ').length).toBeLessThan(32767 / 2)
    const at = args.indexOf('-filter_complex_script')
    expect(at).toBeGreaterThan(-1)
    expect(fs.readFileSync(args[at + 1], 'utf8')).toContain('avgblur')
    expect(args).not.toContain('-filter_complex')
    cancelExport(job.projectId)
  })

  it('even loudness on a timeline without sound says it was too quiet to even out', async () => {
    const job = await startExport({ ...project(2, 'pquiet'), sound: { loudness: 'online' } }, req)
    expect(job.loudness).toEqual({ target: 'online', lufs: null, dynamic: false })
    expect(spawned).toHaveLength(1) // no loudness pass, straight to the encode
    cancelExport('pquiet')
  })

  it('the loudness pass puts its graph in a file too', async () => {
    const p = project(2, 'ploud')
    p.assets = p.assets.map((a) => ({ ...a, hasAudio: true }))
    finishWith = { stderr: '{ "input_i" : "-20.0", "input_tp" : "-3.0", "input_lra" : "4.0", "input_thresh" : "-30.0", "target_offset" : "0.1" }', code: 0 }
    await startExport({ ...p, sound: { loudness: 'tv' } }, req)
    const pass1 = spawned[0]
    expect(pass1.slice(-3)).toEqual(['-f', 'null', '-'])
    expect(pass1).not.toContain('-filter_complex')
    const at = pass1.indexOf('-filter_complex_script')
    expect(at).toBeGreaterThan(-1)
    // Pass 1 runs inside the job (part 6): the encode starts once it has measured.
    for (let i = 0; i < 100 && spawned.length < 2; i++) await new Promise((r) => setTimeout(r, 5))
    expect(spawned[1]).toContain('-filter_complex_script') // the encode, with the measured values
  })

  it('a finished job is dropped ten minutes after it was first seen finished, a running one never', async () => {
    spawnThrows = Object.assign(new Error('spawn ENAMETOOLONG'), { code: 'ENAMETOOLONG' })
    await startExport(project(2, 'pprune'), req)
    spawnThrows = null
    const t = Date.now()
    expect(getExportJob('pprune', t)?.status).toBe('error')
    expect(getExportJob('pprune', t + 9 * 60_000)).not.toBeNull()
    expect(getExportJob('pprune', t + 11 * 60_000)).toBeNull()
  })

  it('a spawn that throws ends the job in an error, so the next export is not handed a stuck job', async () => {
    spawnThrows = Object.assign(new Error('spawn ENAMETOOLONG'), { code: 'ENAMETOOLONG' })
    const job = await startExport(project(2, 'pthrow'), req)
    expect(job.status).toBe('error')
    expect(getExportJob('pthrow')?.status).toBe('error')
    spawnThrows = null
    const again = await startExport(project(2, 'pthrow'), req)
    expect(again).not.toBe(job)
    expect(spawned).toHaveLength(1)
    cancelExport('pthrow')
  })

  it('the export refuses while a made file failed, naming the clip', async () => {
    const p = project(1, 'pstab')
    p.tracks = p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, grade: undefined, frame: { mode: 'fit' as const, stabilise: true } })) }))
    const job = await startExport(p, req)
    expect(job.stage).toBe('Making stabilised and slow-motion clips…')
    for (let i = 0; i < 50 && getExportJob('pstab')!.status === 'running'; i++) await new Promise((r) => setTimeout(r, 10))
    expect(getExportJob('pstab')).toMatchObject({ status: 'error', error: 'c: This ffmpeg cannot stabilise' })
    expect(spawned).toHaveLength(0)
  })

  it('a made file that is ready renders at once, read from the cache', async () => {
    madeFiles.set('stabilise', path.join(OUT, 'stable.mp4'))
    const p = project(1, 'pready')
    p.tracks = p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, grade: undefined, frame: { mode: 'fit' as const, stabilise: true } })) }))
    const job = await startExport(p, req)
    expect(job.stage).toBeUndefined()
    expect(spawned[0]).toContain(path.join(OUT, 'stable.mp4'))
    cancelExport('pready')
    madeFiles.clear()
  })
})

describe('finishing on ComfyUI (part 5)', () => {
  afterEach(() => { spawned.length = 0; finishWith = null; finished.length = 0; finishGate = Promise.resolve() })
  const settle = async (id: string) => { for (let i = 0; i < 100 && getExportJob(id)!.status === 'running'; i++) await new Promise((r) => setTimeout(r, 5)) }

  it('Smoother motion renders the pass at 24 fps outside the Gallery, then finishes it on ComfyUI into the Gallery file', async () => {
    finishWith = { stderr: '', code: 0 }
    const job = await startExport(project(1, 'p36'), { ...(req as object), fps: 36, finish: { upscale: true, sharpen: false, grain: false } } as never)
    await settle('p36')
    const args = spawned[0]
    expect(args[args.indexOf('-r') + 1]).toBe('24')
    const pass = args[args.length - 1]
    expect(pass).toContain(path.join(OUT, 'video-editing-finish'))
    expect(finished).toHaveLength(1)
    expect(finished[0]).toMatchObject({ pass, post: { rife: true, upscale: true } })
    // ComfyUI's result is copied into the staging folder, then moved into the Gallery's.
    expect(finished[0].out).toContain(path.join(OUT, 'video-editing-finish'))
    expect(job.outputPath).toContain(path.join('video', 'VideoEditing'))
    expect(getExportJob('p36')!.status).toBe('done')
    // Film Studio's frame gets the file as ComfyUI output-relative (light editor).
    expect(getExportJob('p36')!.outputRel).toMatch(/^video\/VideoEditing\/.+\.mp4$/)
    // …and its length, for Film Studio's "Exported · <name> · 0:04" (minor 13).
    expect(getExportJob('p36')!.durationSec).toBeGreaterThan(0)
    expect(fs.readFileSync(getExportJob('p36')!.outputPath, 'utf8')).toBe('finished')
    expect(fs.existsSync(finished[0].out)).toBe(false)
  })

  it('a cancel while ComfyUI finishes aborts it and leaves nothing behind', async () => {
    finishWith = { stderr: '', code: 0 }
    let release!: () => void
    finishGate = new Promise((r) => { release = r })
    const job = await startExport(project(1, 'p36c'), { ...(req as object), fps: 36 } as never)
    for (let i = 0; i < 100 && finished.length === 0; i++) await new Promise((r) => setTimeout(r, 5))
    expect(getExportJob('p36c')!.stage).toMatch(/ComfyUI/)
    expect(cancelExport('p36c')).toBe(true)
    expect(finished[0].aborted()).toBe(true)
    release()
    await new Promise((r) => setTimeout(r, 20))
    expect(getExportJob('p36c')!.status).toBe('cancelled')
    expect(fs.existsSync(job.outputPath)).toBe(false)
    expect(fs.existsSync(finished[0].pass)).toBe(false)
  })

  it('without Smoother motion or Upscale nothing goes to ComfyUI, and Sharpen and Film grain go into the pass', async () => {
    finishWith = { stderr: '', code: 0 }
    await startExport(project(1, 'p24'), { ...(req as object), finish: { upscale: false, sharpen: true, grain: true } } as never)
    await settle('p24')
    expect(finished).toHaveLength(0)
    expect(getExportJob('p24')!.status).toBe('done')
    const graphFile = spawned[0][spawned[0].indexOf('-filter_complex_script') + 1]
    expect(graphFile).toBeTruthy()
  })
})

describe('finishing after the final review (part 5)', () => {
  afterEach(() => { spawned.length = 0; graphs.length = 0; finishWith = null; finished.length = 0; finishGate = Promise.resolve() })
  const settle = async (id: string) => { for (let i = 0; i < 100 && getExportJob(id)!.status === 'running'; i++) await new Promise((r) => setTimeout(r, 5)) }

  it('Sharpen and Film grain go to ComfyUI after RIFE and the upscale, and the pass is made at top quality (#2)', async () => {
    finishWith = { stderr: '', code: 0 }
    await startExport(project(1, 'pfin'), { ...(req as object), fps: 36, quality: 40, finish: { upscale: false, sharpen: true, grain: true } } as never)
    await settle('pfin')
    expect(finished[0].post).toEqual({ rife: true, upscale: false, sharpen: true, grain: true })
    expect(graphs[0]).not.toMatch(/noise=c0s/)
    const args = spawned[0]
    expect(args[args.indexOf('-crf') + 1]).toBe(String(crfFor(100)))
  })

  it('a long export with Smoother motion is not refused: ComfyUI finishes it in chunks (part 7)', async () => {
    const job = await startExport(project(40, 'plong'), { ...(req as object), fps: 36 } as never)
    expect(job.status).toBe('running')
    expect(spawned).toHaveLength(1)
    cancelExport('plong')
  })
})

describe('export files (part 6)', () => {
  afterEach(() => { spawned.length = 0; procs.length = 0; finishWith = null; finished.length = 0; finishGate = Promise.resolve() })
  const settle = async (id: string) => { for (let i = 0; i < 100 && getExportJob(id)!.status === 'running'; i++) await new Promise((r) => setTimeout(r, 5)) }
  const named = (id: string, name: string) => ({ ...project(1, id), name })

  it('ffmpeg writes into the staging folder and the Gallery file appears only after it exits 0', async () => {
    const job = await startExport(named('pstage', 'Staged'), req)
    const proc = procs[procs.length - 1]
    const out = spawned[spawned.length - 1][spawned[spawned.length - 1].length - 1]
    expect(out).toContain(path.join(OUT, 'video-editing-finish'))
    expect(fs.existsSync(job.outputPath)).toBe(false)
    fs.writeFileSync(out, 'video')
    proc.emit('close', 0)
    await settle('pstage')
    expect(getExportJob('pstage')!.status).toBe('done')
    expect(fs.readFileSync(getExportJob('pstage')!.outputPath, 'utf8')).toBe('video')
    expect(fs.existsSync(out)).toBe(false)
  })

  it('two exports of one name get two files', async () => {
    const a = await startExport(named('ptwin1', 'Twin'), req)
    const b = await startExport(named('ptwin2', 'Twin'), req)
    expect(path.basename(a.outputPath)).toBe('Twin.mp4')
    expect(path.basename(b.outputPath)).toBe('Twin (2).mp4')
    cancelExport('ptwin1')
    cancelExport('ptwin2')
  })

  it('a name taken while the export ran is not overwritten', async () => {
    const job = await startExport(named('ptaken', 'Taken'), req)
    const first = job.outputPath
    fs.mkdirSync(path.dirname(first), { recursive: true })
    fs.writeFileSync(first, 'someone else')
    const proc = procs[procs.length - 1]
    const out = spawned[spawned.length - 1][spawned[spawned.length - 1].length - 1]
    fs.writeFileSync(out, 'video')
    proc.emit('close', 0)
    await settle('ptaken')
    const done = getExportJob('ptaken')!
    expect(done.status).toBe('done')
    expect(done.outputPath).not.toBe(first)
    expect(path.basename(done.outputPath)).toBe('Taken (2).mp4')
    expect(fs.readFileSync(first, 'utf8')).toBe('someone else')
    expect(fs.readFileSync(done.outputPath, 'utf8')).toBe('video')
  })

  it('sweepStaging removes staging files older than 24 hours and keeps newer and running ones', () => {
    const dir = path.join(OUT, 'video-editing-finish')
    fs.mkdirSync(dir, { recursive: true })
    const old = path.join(dir, 'old.mp4')
    const running = path.join(dir, 'running.mp4')
    const fresh = path.join(dir, 'fresh.mp4')
    for (const f of [old, running, fresh]) fs.writeFileSync(f, 'x')
    const now = Date.now()
    const dayAgo = (now - 25 * 3600_000) / 1000
    fs.utimesSync(old, dayAgo, dayAgo)
    fs.utimesSync(running, dayAgo, dayAgo)
    sweepStaging(OUT, now, new Set([running]))
    expect(fs.existsSync(old)).toBe(false)
    expect(fs.existsSync(running)).toBe(true)
    expect(fs.existsSync(fresh)).toBe(true)
  })
})

describe('the export job says what it is doing (part 6)', () => {
  afterEach(() => { spawned.length = 0; procs.length = 0; finishWith = null; finished.length = 0; finishGate = Promise.resolve(); ignoreAbort = false; comfyUp = true; ensured = 0 })
  const settle = async (id: string) => { for (let i = 0; i < 100 && getExportJob(id)!.status === 'running'; i++) await new Promise((r) => setTimeout(r, 5)) }

  it("a cancel while ComfyUI's result is copied stays cancelled and leaves no file", async () => {
    finishWith = { stderr: '', code: 0 }
    ignoreAbort = true
    let release!: () => void
    finishGate = new Promise((r) => { release = r })
    await startExport(project(1, 'pcopy'), { ...(req as object), fps: 36 } as never)
    for (let i = 0; i < 100 && finished.length === 0; i++) await new Promise((r) => setTimeout(r, 5))
    expect(cancelExport('pcopy')).toBe(true)
    release()
    await new Promise((r) => setTimeout(r, 20))
    const job = getExportJob('pcopy')!
    expect(job.status).toBe('cancelled')
    expect(fs.existsSync(job.outputPath)).toBe(false)
    expect(fs.existsSync(finished[0].out)).toBe(false)
  })

  it('with ComfyUI down, Smoother motion is refused before anything runs', async () => {
    comfyUp = false
    await expect(startExport(project(1, 'pdown'), { ...(req as object), fps: 36 } as never))
      .rejects.toThrow('ComfyUI is not running. Start it for Smoother motion or Upscale, or turn them off.')
    expect(spawned).toHaveLength(0)
  })

  it('missing clips are refused before made files are made', async () => {
    const p = project(2, 'pgone')
    p.assets = [...p.assets, { ...p.assets[0], id: 'gone', filename: 'gone.mp4', path: path.join(OUT, 'gone.mp4'), offline: true }]
    p.tracks = p.tracks.map((t) => ({ ...t, clips: t.clips.map((c, i) => (i === 0 ? { ...c, frame: { mode: 'fit' as const, stabilise: true } } : { ...c, assetId: 'gone' })) }))
    await expect(startExport(p, req)).rejects.toThrow(/These clips are missing: gone/)
    expect(ensured).toBe(0)
    expect(spawned).toHaveLength(0)
  })

  it('the loudness pass runs inside the job', async () => {
    const p = project(2, 'plstage')
    p.assets = p.assets.map((a) => ({ ...a, hasAudio: true }))
    const job = await Promise.race([startExport({ ...p, sound: { loudness: 'tv' } }, req), new Promise<'hung'>((r) => setTimeout(() => r('hung'), 300))])
    expect(job).not.toBe('hung')
    expect((job as { stage?: string }).stage).toBe('Measuring loudness…')
    expect(spawned[spawned.length - 1].slice(-3)).toEqual(['-f', 'null', '-'])
    cancelExport('plstage')
    procs[procs.length - 1].emit('close', 1)
    await settle('plstage')
    expect(getExportJob('plstage')!.status).toBe('cancelled')
  })

  it("a failed pass reports a plain message and keeps ffmpeg's lines as detail", async () => {
    finishWith = { stderr: 'frame=  12\n[out] Error writing trailer: No space left on device\n', code: 1 }
    await startExport(project(1, 'pfull'), req)
    await settle('pfull')
    const job = getExportJob('pfull')!
    expect(job.status).toBe('error')
    expect(job.error).toBe('The disk is full. Free some space and export again.')
    expect(job.detail).toContain('No space left on device')
  })
})

describe('the export job after the final review (part 6)', () => {
  afterEach(() => { spawned.length = 0; procs.length = 0; finishWith = null; capsGate = Promise.resolve(); noneReady = false; madeFiles.clear(); vi.restoreAllMocks() })
  const settle = async (id: string) => { for (let i = 0; i < 100 && getExportJob(id)!.status === 'running'; i++) await new Promise((r) => setTimeout(r, 5)) }

  it('a cancel just after the made files are made stays cancelled (#3)', async () => {
    madeFiles.set('stabilise', path.join(OUT, 'stable.mp4'))
    noneReady = true
    let release!: () => void
    capsGate = new Promise((r) => { release = r })
    const p = project(1, 'pmade')
    p.tracks = p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, grade: undefined, frame: { mode: 'fit' as const, stabilise: true } })) }))
    await startExport(p, req)
    for (let i = 0; i < 50 && ensured === 0; i++) await new Promise((r) => setTimeout(r, 5))
    await new Promise((r) => setTimeout(r, 10)) // the job is in render, waiting
    expect(cancelExport('pmade')).toBe(true)
    release()
    await new Promise((r) => setTimeout(r, 30))
    expect(getExportJob('pmade')!.status).toBe('cancelled')
    expect(spawned).toHaveLength(0)
  })

  it('a rename the system refuses (another drive) copies the finished file instead (#6)', async () => {
    const real = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementation((a, b) => {
      if (String(b).includes(path.join('video', 'VideoEditing'))) throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' })
      return real(a, b)
    })
    finishWith = { stderr: '', code: 0 }
    await startExport({ ...project(1, 'pxdev'), name: 'Across' }, req)
    await settle('pxdev')
    const job = getExportJob('pxdev')!
    expect(job.status).toBe('done')
    expect(fs.readFileSync(job.outputPath, 'utf8')).toBe('video')
  })

  it('a finished export that cannot be moved is kept and named, never deleted (#6)', async () => {
    vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }) })
    vi.spyOn(fs, 'copyFileSync').mockImplementation(() => { throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }) })
    finishWith = { stderr: '', code: 0 }
    await startExport({ ...project(1, 'pperm'), name: 'Held' }, req)
    await settle('pperm')
    const job = getExportJob('pperm')!
    expect(job.status).toBe('error')
    const staged = spawned[spawned.length - 1][spawned[spawned.length - 1].length - 1]
    expect(fs.existsSync(staged)).toBe(true)
    expect(job.error).toContain(staged)
  })
})

describe('one export at a time (long-film round, items 9, 10)', () => {
  afterEach(() => { spawned.length = 0; procs.length = 0; finishWith = null; capsGate = Promise.resolve(); noneReady = false; madeFiles.clear(); titlesThrow = false })
  const settle = async (id: string) => { for (let i = 0; i < 100 && getExportJob(id)!.status === 'running'; i++) await new Promise((r) => setTimeout(r, 5)) }

  it('two starts while the first is still preparing return the same job and spawn one ffmpeg', async () => {
    let release!: () => void
    capsGate = new Promise((r) => { release = r })
    const first = startExport(project(2, 'ptwice'), req)
    const second = startExport(project(2, 'ptwice'), req)
    release()
    const [a, b] = await Promise.all([first, second])
    expect(b).toBe(a)
    await new Promise((r) => setTimeout(r, 20))
    expect(spawned).toHaveLength(1)
    cancelExport('ptwice')
  })

  it('a start with other settings while one runs is refused, not answered with the running job (minors round, review #16)', async () => {
    let release!: () => void
    capsGate = new Promise((r) => { release = r })
    const first = startExport(project(2, 'pother'), req)
    const other = await startExport(project(2, 'pother'), { ...(req as object), quality: 80 } as never).catch((e: Error) => e)
    expect(other).toBeInstanceOf(Error)
    expect((other as Error).message).toMatch(/already exporting/)
    release()
    expect((await first).status).toBe('running')
    cancelExport('pother')
  })

  it('a throw while preparing ends the job in an error with its message, and the next export starts', async () => {
    titlesThrow = true
    const job = await startExport(project(2, 'pdisk'), req).catch((e: Error) => e)
    expect(getExportJob('pdisk')).toMatchObject({ status: 'error', error: expect.stringContaining('no space left') })
    expect(job instanceof Error ? job.message : job.status).toMatch(/no space left|error/)
    titlesThrow = false
    const again = await startExport(project(2, 'pdisk'), req)
    expect(again.status).toBe('running')
    expect(spawned).toHaveLength(1)
    cancelExport('pdisk')
  })

  it('a start refused after a cancel let a newer export in leaves the newer job alone', async () => {
    let release!: () => void
    comfyGate = new Promise((r) => { release = r })
    const refused = startExport(project(1, 'prefused'), { ...(req as object), fps: 36 } as never).catch((e: Error) => e)
    expect(cancelExport('prefused')).toBe(true)
    const newer = await startExport(project(1, 'prefused'), req)
    comfyUp = false
    release()
    expect(await refused).toBeInstanceOf(Error)
    comfyUp = true
    comfyGate = Promise.resolve()
    expect(getExportJob('prefused')).toBe(newer)
    cancelExport('prefused')
  })

  it('a cancel while made files are made ends the job cancelled at once, and a new export can start', async () => {
    madeFiles.set('stabilise', path.join(OUT, 'stable.mp4'))
    noneReady = true
    const p = project(1, 'pmaking')
    p.tracks = p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, grade: undefined, frame: { mode: 'fit' as const, stabilise: true } })) }))
    const job = await startExport(p, req)
    expect(cancelExport('pmaking')).toBe(true)
    expect(getExportJob('pmaking')!.status).toBe('cancelled')
    noneReady = false
    const again = await startExport(p, req)
    expect(again).not.toBe(job)
    await settle('pmaking')
  })
})

describe('long films and the command line (long-film round, item 8)', () => {
  afterEach(() => { spawned.length = 0; spawnedIn.length = 0; procs.length = 0; finishWith = null })

  /** n clips, each its own take with sound, in `dir` under long names as the Film Studio hand-off would copy them. */
  function takes(n: number, id: string, dir: string): MovieProject {
    fs.mkdirSync(dir, { recursive: true })
    const assets = Array.from({ length: n }, (_, i) => {
      const file = path.join(dir, `1733400000${String(i).padStart(3, '0')}-Raccoon_H3_take_${String(i).padStart(5, '0')}_.mp4`)
      fs.writeFileSync(file, '')
      return { id: `a${i}`, kind: 'video' as const, source: 'imported' as const, path: file, filename: path.basename(file), durationSec: 5, width: 1920, height: 1080, hasAudio: true }
    })
    return relayoutVideo({
      version: 2, id, name: 'Ten minutes', createdAt: '', modifiedAt: '',
      settings: { width: 1920, height: 1080, fps: 24, shape: '16:9' },
      assets,
      tracks: [{ id: 'v', kind: 'video', clips: assets.map((a, i) => ({ id: `c${i}`, assetId: a.id, startSec: 0, inSec: 0, outSec: 5, volume: 1 })) }],
    })
  }

  it('a 150-take film with its files in the project folder starts ffmpeg in the projects folder, under 32,000 characters', async () => {
    const { PROJECTS_DIR } = await import('./projects')
    const id = 'long-film-check-150'
    const dir = path.join(PROJECTS_DIR, id, 'assets')
    try {
      await startExport(takes(150, id, dir), req)
      expect(spawnedIn[0]).toBe(PROJECTS_DIR)
      expect(spawned[0].join(' ').length).toBeLessThan(32_000)
      expect(spawned[0]).toContain(path.join(id, 'assets', '1733400000000-Raccoon_H3_take_00000_.mp4'))
      cancelExport(id)
    } finally {
      fs.rmSync(path.join(PROJECTS_DIR, id), { recursive: true, force: true })
    }
  })

  it('a film still over the limit is refused with a plain message before ffmpeg starts', async () => {
    const id = 'long-film-check-300'
    const dir = path.join(OUT, 'a folder outside the projects folder with a long name', 'and another level of folders')
    const job = await startExport(takes(300, id, dir), req)
    for (let i = 0; i < 50 && getExportJob(id)!.status === 'running'; i++) await new Promise((r) => setTimeout(r, 5))
    expect(getExportJob(id)).toMatchObject({ status: 'error', error: 'This film has too many clips for one export on Windows (300 clips). Export it in two parts.' })
    expect(job.projectId).toBe(id)
    expect(spawned).toHaveLength(0)
  })
})

describe('a clip whose file was made again (minors round, review #16)', () => {
  it('takes the sound the file has now, not what it had when it was added', async () => {
    const p = project(2, 'pretake')
    p.assets = [{ ...p.assets[0], hasAudio: true }, { ...p.assets[0], id: 'b', hasAudio: false }, { ...p.assets[0], id: 'gone', hasAudio: true }]
    const probed: string[] = []
    const out = await soundAsOnDisk(p, async (file) => { probed.push(file); if (probed.length === 3) throw new Error('missing'); return { hasAudio: probed.length === 2 } })
    expect(out.assets.map((a) => a.hasAudio)).toEqual([false, true, true]) // the third could not be read: as it was
  })
})
