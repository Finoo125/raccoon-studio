/**
 * The Film API end to end against a RUNNING Raccoon Studio and ComfyUI with H3:
 * info → draft render → Continue from an uploaded clip → finish → save into the
 * gallery → delete everything again. Three real renders (~10 min on a 5090).
 *
 * Skipped unless `LIVE_RENDER=1`, like the other live tests here:
 *   npm run dev   (second terminal; Raccoon starts ComfyUI)
 *   LIVE_RENDER=1 node_modules/.bin/vitest run src/lib/film/film-api.live.test.ts
 *
 * RACCOON_URL (default http://127.0.0.1:3000) and FILM_LIVE_CHECKPOINT (default
 * `eros`, the checkpoint the dev box has; the stock base works too) change the target.
 *
 * The picture leg (plan 1B) runs on its own with `-t pictures`: tasks, new ×2, an
 * angle, face from card, a Krea2 picture right after the swap (claude-context's
 * Krea2 black-frame poison), upscale, cleanup.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { probeMedia } from '@/lib/movies/ffprobe'
import { ffmpegBin } from '@/lib/movies/ffmpeg-bin'

const LIVE = process.env.LIVE_RENDER === '1'
const RACCOON = process.env.RACCOON_URL ?? 'http://127.0.0.1:3000'
const API = `${RACCOON}/api/film/v1`
const CHECKPOINT = process.env.FILM_LIVE_CHECKPOINT ?? 'eros'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Job { id: string; status: string; files: string[]; error?: string; progress?: { value: number; max: number } }
interface JobAnswer { job: Job; files: { name: string; url: string }[] }

async function json<T>(res: Response): Promise<T> {
  const text = await res.text()
  if (!res.ok) throw new Error(`${res.status} ${res.url}: ${text}`)
  return JSON.parse(text) as T
}
const post = (p: string, body: unknown) =>
  fetch(`${API}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** Poll a job to its end; say whether progress and a live preview were ever seen. */
async function finish(id: string) {
  const started = Date.now()
  let sawProgress = false
  let sawPreview = false
  for (;;) {
    const a = await json<JobAnswer>(await fetch(`${API}/jobs/${id}`))
    if (a.job.progress) sawProgress = true
    if (a.job.status === 'running' && !sawPreview) sawPreview = (await fetch(`${API}/jobs/${id}/preview`)).status === 200
    if (['done', 'error', 'cancelled'].includes(a.job.status)) {
      return { ...a, seconds: Math.round((Date.now() - started) / 1000), sawProgress, sawPreview }
    }
    await sleep(3000)
  }
}

async function upload(bytes: Blob, name: string, kind: string) {
  const form = new FormData()
  form.append('file', bytes, name)
  form.append('kind', kind)
  return json<{ file: string; id?: string }>(await fetch(`${API}/uploads`, { method: 'POST', body: form }))
}

describe.skipIf(!LIVE)('Film API, live', () => {
  it('renders, continues, finishes, saves to the gallery and cleans up', { timeout: 30 * 60_000 }, async () => {
    const info = await json<{ api: number; comfyui: string }>(await fetch(`${API}/info`))
    expect(info.api).toBe(1)
    expect(info.comfyui).toBe('up')

    const draft = { mode: 't2v', prompt: 'A red kite rises over a green hill on a windy afternoon, one continuous shot.',
      seed: 1, durationSeconds: 5, vramMode: 'low', h3Checkpoint: CHECKPOINT, orientation: 'landscape' }
    const first = await finish((await json<{ job: Job }>(await post('/renders', draft))).job.id)
    console.log(`draft: ${first.job.status} in ${first.seconds} s`, first.job.error ?? '')
    expect(first.job.status).toBe('done')
    expect(first.files).toHaveLength(1)
    expect(first.files[0].name).toMatch(/\.mp4$/)
    expect(first.sawProgress).toBe(true)
    expect(first.sawPreview).toBe(true)

    // Continue: Film Studio has moved the take into its film folder, so it comes back as an uploaded clip.
    const take = await (await fetch(`${RACCOON}${first.files[0].url}`)).blob()
    const clip = await upload(take, 'take.mp4', 'clip')
    expect(clip.file).toMatch(/^film\/uploads\//)
    const next = await finish((await json<{ job: Job }>(await post('/renders', { ...draft, seed: 2, continueFrom: clip.file }))).job.id)
    console.log(`continue: ${next.job.status} in ${next.seconds} s`, next.job.error ?? '')
    expect(next.job.status).toBe('done')

    // Finish with the upscale only: the delivered clip is 1.5x the draft.
    const done = await finish((await json<{ job: Job }>(await post('/finish', { clip: clip.file, rife: false, sharpen: false, filmGrain: false }))).job.id)
    console.log(`finish: ${done.job.status} in ${done.seconds} s`, done.job.error ?? '')
    expect(done.job.status).toBe('done')
    const [draftProbe, finishedProbe] = await Promise.all([
      probeMedia(`${RACCOON}${first.files[0].url}`), probeMedia(`${RACCOON}${done.files[0].url}`),
    ])
    expect(draftProbe.width).toBeGreaterThan(0)
    expect(finishedProbe.width).toBe((draftProbe.width ?? 0) * 1.5)

    // Into the gallery and out again, and no film take ever shows up there.
    const finished = await (await fetch(`${RACCOON}${done.files[0].url}`)).blob()
    const saved = await upload(finished, 'Film Studio live test.mp4', 'gallery')
    expect(saved.file).toMatch(/^video\/FilmStudio\/\d{4}-\d{2}-\d{2}\//)
    const gallery = await json<{ images: { id: string; subfolder: string }[] }>(await fetch(`${API}/gallery?media=video&refresh=true`))
    expect(gallery.images.map((i) => i.id)).toContain(saved.id)
    expect(gallery.images.filter((i) => i.subfolder.startsWith('film/'))).toEqual([])
    expect((await json<{ deleted: string[] }>(await post('/gallery/delete', { ids: [saved.id] }))).deleted).toEqual([saved.id])

    for (const j of [first.job, next.job, done.job]) {
      expect((await fetch(`${API}/jobs/${j.id}`, { method: 'DELETE' })).status).toBe(204)
      expect((await fetch(`${API}/jobs/${j.id}`)).status).toBe(404)
    }
    const gone = await fetch(`${API}/uploads`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: clip.file }) })
    expect(gone.status).toBe(204)
    const out = process.env.COMFYUI_OUTPUT_DIR
    if (out) {
      for (const j of [first.job, next.job, done.job]) expect(fs.existsSync(path.join(out, 'film', j.id))).toBe(false)
      expect(fs.existsSync(path.join(out, clip.file))).toBe(false)
    }
  })

  it('pictures: tasks, new, angle, face from card, Krea2 after the swap, upscale', { timeout: 30 * 60_000 }, async () => {
    type Row = { task: string; engine?: string; missing?: string[] }
    const { tasks } = await json<{ tasks: Row[] }>(await fetch(`${API}/images/tasks`))
    expect(tasks.filter((t) => !t.engine)).toEqual([])

    const picture = async (body: Record<string, unknown>) => {
      const { jobs } = await json<{ jobs: Job[] }>(await post('/images', body))
      return Promise.all(jobs.map((j) => finish(j.id)))
    }
    const log = (what: string, r: Awaited<ReturnType<typeof finish>>) => console.log(`${what}: ${r.job.status} in ${r.seconds} s`, r.job.error ?? '')
    const all: Job[] = []

    const made = await picture({ task: 'new', seed: 5, count: 2, aspect: 2 / 3,
      prompt: 'portrait photo of a man in his forties with a short grey beard, blue sweater, standing in a park' })
    made.forEach((r) => { log('new', r); all.push(r.job) })
    expect(made.map((r) => r.job.status)).toEqual(['done', 'done'])
    for (const r of made) expect(r.files[0].name).toMatch(/\.png$/)
    const [a, b] = made.map((r) => r.job.files[0])

    const [angle] = await picture({ task: 'angle', seed: 5, source: a, prompt: 'seen from his left side' })
    log('angle', angle); all.push(angle.job)
    expect(angle.job.status).toBe('done')

    // Review Focus 2, set up the way the poison needs it (claude-context, "A FACE SWAP ON KREA2 POISONS
    // ComfyUI"): Krea2 loaded and rendered BEFORE the swap. A fresh prompt per run, so nothing comes
    // from ComfyUI's cache.
    const run = Date.now()
    const kreaPrompt = `a red kite over a green hill on a windy afternoon, take ${run}`
    const [before] = await picture({ task: 'new', seed: run % 100_000, model: 'krea2-turbo', prompt: kreaPrompt })
    log('krea2 before the swap', before); all.push(before.job)
    expect(before.job.status).toBe('done')

    // The face of picture b, as Film Studio would send a card's face close-up.
    const faceBytes = await (await fetch(`${RACCOON}${made[1].files[0].url}`)).blob()
    const form = new FormData()
    form.append('file', faceBytes, 'face.png')
    form.append('kind', 'image')
    const face = (await json<{ file: string }>(await fetch(`${API}/uploads`, { method: 'POST', body: form }))).file
    const [swap] = await picture({ task: 'face-from-card', seed: 5, source: a, faces: [face], sourceLineage: ['qwen21'] })
    log('face from card', swap); all.push(swap.job)
    expect(swap.job.status).toBe('done')

    // Then two Krea2 renders of the SAME prompt on new seeds: a poisoned process gives one more good render
    // to a changed prompt, never two in a row, and every one after is a ~5 KB black frame.
    const after = await picture({ task: 'new', seed: (run + 1) % 100_000, count: 2, model: 'krea2-turbo', prompt: kreaPrompt })
    for (const krea of after) {
      log('krea2 after the swap', krea); all.push(krea.job)
      expect(krea.job.status).toBe('done')
      const kreaUrl = `${RACCOON}${krea.files[0].url}`
      const bytes = (await (await fetch(kreaUrl)).arrayBuffer()).byteLength
      const gray = execFileSync(ffmpegBin(), ['-v', 'error', '-i', kreaUrl, '-vf', 'scale=64:64,format=gray', '-f', 'rawvideo', '-'])
      const luminance = gray.reduce((n, v) => n + v, 0) / gray.length
      console.log(`krea2 after the swap: ${bytes} bytes, mean luminance ${luminance.toFixed(1)}`)
      expect(bytes).toBeGreaterThan(50_000)
      expect(luminance).toBeGreaterThan(10)
    }

    const [up] = await picture({ task: 'upscale', seed: 5, source: b })
    log('upscale', up); all.push(up.job)
    expect(up.job.status).toBe('done')
    const [src, big] = await Promise.all([probeMedia(`${RACCOON}${made[1].files[0].url}`), probeMedia(`${RACCOON}${up.files[0].url}`)])
    expect(big.width).toBe(Math.round((src.width ?? 0) * 1.5))

    for (const j of all) expect((await fetch(`${API}/jobs/${j.id}`, { method: 'DELETE' })).status).toBe(204)
    const gone = await fetch(`${API}/uploads`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: face }) })
    expect(gone.status).toBe(204)
  })
})
