/**
 * Picture Studio's fallbacks and film-shape rule, measured for the owner to judge
 * (plan 1B Task 6, Picture Studio spec §5.1–5.2). Against a RUNNING Raccoon and
 * ComfyUI, through the Film API like Film Studio:
 *   - fixtures, made once and kept: a character, its face close-up, a kitchen and
 *     a scene of her in it;
 *   - every instruction task forced onto FLUX 3 Klein Edit, and "change" onto MOSS
 *     Edit (the under-16 GB engines), 3 seeds each;
 *   - the film shape three ways at 16:9, 3 seeds each, through the request's `shape`:
 *     (a) `place` first, (b) `canvas` (an empty 16:9 canvas first, the default),
 *     (c) `expand` (the character first, then expand).
 * Writes the pictures, `index.html` (contact sheet) and `results.json` to
 * RACCOON_MEASURE_OUT (default <COMFYUI_OUTPUT_DIR>/film-measure/<date>/); the
 * fixtures stay in <COMFYUI_OUTPUT_DIR>/film-measure/fixtures/. ≈40 renders.
 * Run 1 (2026-11-19) and the verdicts: Raccoon's docs/claude-context.md, Film API.
 *
 *   npm run dev   (second terminal)
 *   LIVE_RENDER=1 COMFYUI_OUTPUT_DIR=<ComfyUI output> node_modules/.bin/vitest run src/lib/film/film-images-measure.live.test.ts
 *
 * MEASURE_ONLY=<task,…|shape> re-runs only those groups (after a wording fix).
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { probeMedia } from '@/lib/movies/ffprobe'

const LIVE = process.env.LIVE_RENDER === '1'
const RACCOON = process.env.RACCOON_URL ?? 'http://127.0.0.1:3000'
const API = `${RACCOON}/api/film/v1`
const ONLY = process.env.MEASURE_ONLY?.split(',')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const FILM = 16 / 9

interface Job { id: string; status: string; error?: string; recipe: { engine: string; seed: number } }
interface JobAnswer { job: Job; files: { name: string; url: string }[] }
interface Result { group: string; way?: string; engine: string; seed: number; status: string; seconds: number; file?: string; width?: number; height?: number; error?: string }

async function json<T>(res: Response): Promise<T> {
  const text = await res.text()
  if (!res.ok) throw new Error(`${res.status} ${res.url}: ${text}`)
  return JSON.parse(text) as T
}

async function upload(file: string): Promise<string> {
  const form = new FormData()
  form.append('file', new Blob([fs.readFileSync(file)]), path.basename(file))
  form.append('kind', 'image')
  return (await json<{ file: string }>(await fetch(`${API}/uploads`, { method: 'POST', body: form }))).file
}

/** POST images, wait for every job, copy each picture into `dir`, delete the jobs. */
async function render(body: Record<string, unknown>, dir: string, name: string): Promise<Result[]> {
  const started = Date.now()
  const { jobs } = await json<{ jobs: Job[] }>(await fetch(`${API}/images`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }))
  const out: Result[] = []
  for (const job of jobs) {
    let a: JobAnswer
    for (;;) {
      a = await json<JobAnswer>(await fetch(`${API}/jobs/${job.id}`))
      if (['done', 'error', 'cancelled'].includes(a.job.status)) break
      await sleep(2000)
    }
    const r: Result = { group: name, engine: job.recipe.engine, seed: job.recipe.seed, status: a.job.status,
      seconds: Math.round((Date.now() - started) / 1000), ...(a.job.error ? { error: a.job.error } : {}) }
    if (a.files[0]) {
      const file = `${name}-${job.recipe.seed}.png`
      fs.writeFileSync(path.join(dir, file), Buffer.from(await (await fetch(`${RACCOON}${a.files[0].url}`)).arrayBuffer()))
      const p = await probeMedia(path.join(dir, file))
      Object.assign(r, { file, width: p.width, height: p.height })
    }
    await fetch(`${API}/jobs/${job.id}`, { method: 'DELETE' })
    console.log(`${name} seed ${r.seed}: ${r.status} on ${r.engine}, ${r.width}×${r.height}, ${r.seconds} s ${r.error ?? ''}`)
    out.push(r)
  }
  return out
}

/** A fixture picture, rendered once into `fixtures/` and reused by later runs. */
async function fixture(dir: string, name: string, body: Record<string, unknown>): Promise<string> {
  const file = path.join(dir, `${name}.png`)
  if (!fs.existsSync(file)) {
    const [r] = await render({ ...body, count: 1 }, dir, name)
    expect(r.status).toBe('done')
    fs.renameSync(path.join(dir, r.file!), file)
  }
  return file
}

const filmShape = (r: Result) => (r.width && r.height && Math.abs(r.width / r.height / FILM - 1) <= 0.01 ? '16:9 ✓' : '16:9 ✗')

function contactSheet(rows: { title: string; note: string; inputs: string[]; results: Result[] }[]): string {
  const cell = (src: string, caption: string) =>
    `<figure><a href="${src}"><img src="${src}" loading="lazy"></a><figcaption>${caption}</figcaption></figure>`
  const body = rows.map((row) => `<section><h2>${row.title}</h2><p>${row.note}</p><div class="row">${
    row.inputs.map((i) => cell(i, `input: ${path.basename(i)}`)).join('')}<span class="sep"></span>${
    row.results.map((r) => r.file ? cell(r.file, `seed ${r.seed} · ${r.engine} · ${r.width}×${r.height} · ${filmShape(r)} · ${r.seconds} s`)
      : `<figure class="err">seed ${r.seed}: ${r.status} ${r.error ?? ''}</figure>`).join('')}</div></section>`).join('\n')
  return `<!doctype html><meta charset="utf-8"><title>Film pictures measure</title><style>
body{background:#141414;color:#ddd;font:14px system-ui;margin:16px}h2{margin:24px 0 4px;font-size:16px}p{margin:0 0 8px;color:#999}
.row{display:flex;gap:8px;align-items:flex-start;overflow-x:auto}figure{margin:0;flex:0 0 auto}img{height:260px;display:block;border:1px solid #333}
figcaption{font-size:12px;color:#aaa;max-width:360px}.sep{width:2px;align-self:stretch;background:#555}.err{color:#f77;width:200px}</style>
<h1>Picture fallbacks and film shape</h1><p>Judge each fallback: the task visibly happened, people still match by eye, no garbage. Film shape: which way wins.</p>
${body}`
}

describe.skipIf(!LIVE)('Film pictures, measured', () => {
  it('renders the fallbacks and the film-shape ways', { timeout: 120 * 60_000 }, async () => {
    const root = process.env.COMFYUI_OUTPUT_DIR ? path.join(process.env.COMFYUI_OUTPUT_DIR, 'film-measure') : process.env.RACCOON_MEASURE_OUT
    if (!root) throw new Error('Set RACCOON_MEASURE_OUT or COMFYUI_OUTPUT_DIR')
    const fixtures = path.join(root, 'fixtures')
    const dir = process.env.RACCOON_MEASURE_OUT ?? path.join(root, new Date().toISOString().slice(0, 10))
    fs.mkdirSync(fixtures, { recursive: true })
    fs.mkdirSync(dir, { recursive: true })

    const character = await fixture(fixtures, 'character', { task: 'new', seed: 11, aspect: 2 / 3,
      prompt: 'full-body photo of a woman in her thirties, short red hair, freckles, green canvas jacket, white shirt, dark jeans, standing, neutral studio background' })
    const characterUp = await upload(character)
    const face = await fixture(fixtures, 'face', { task: 'face-closeup', seed: 11, source: characterUp })
    const kitchen = await fixture(fixtures, 'kitchen', { task: 'empty-place', seed: 11, aspect: FILM,
      prompt: 'a small cosy kitchen with a wooden table in the middle, window on the left, morning light' })
    const [faceUp, kitchenUp] = await Promise.all([upload(face), upload(kitchen)])
    const cast = [{ file: faceUp, role: 'face', name: 'Mara' }, { file: characterUp, role: 'character', name: 'Mara' }]
    const scene = await fixture(fixtures, 'scene', { task: 'new', seed: 11, aspect: FILM, references: [{ file: kitchenUp, role: 'place' }, ...cast],
      prompt: 'The woman from picture 3 stands at the wooden table in the kitchen from picture 1, cutting vegetables; her face as in picture 2.' })
    const sceneUp = await upload(scene)
    const rel = (f: string) => path.relative(dir, f).replace(/\\/g, '/')

    const fallbacks: { task: string; model: string; source: string; sourceFile: string; prompt?: string; refs?: boolean }[] = [
      { task: 'angle', model: 'klein-edit', source: sceneUp, sourceFile: scene, prompt: 'seen from a low angle at her side', refs: true },
      { task: 'framing', model: 'klein-edit', source: sceneUp, sourceFile: scene, prompt: 'much closer: a medium close-up of the woman', refs: true },
      { task: 'weather', model: 'klein-edit', source: sceneUp, sourceFile: scene, prompt: 'night, rain on the window', refs: true },
      { task: 'relight', model: 'klein-edit', source: sceneUp, sourceFile: scene, prompt: 'warm evening light from the left', refs: true },
      { task: 'sheet', model: 'klein-edit', source: characterUp, sourceFile: character },
      { task: 'face-closeup', model: 'klein-edit', source: characterUp, sourceFile: character },
      { task: 'change', model: 'moss-edit', source: sceneUp, sourceFile: scene, prompt: 'make her jacket blue' },
      { task: 'change', model: 'qwen21-edit', source: sceneUp, sourceFile: scene, prompt: 'make her jacket blue' },
    ]
    const rows: Parameters<typeof contactSheet>[0] = []
    const results: Result[] = []
    for (const f of fallbacks) {
      if (ONLY && !ONLY.includes(f.task)) continue
      const rs = await render({ task: f.task, model: f.model, source: f.source, seed: 21, count: 3,
        ...(f.prompt ? { prompt: f.prompt } : {}), ...(f.refs ? { references: cast } : {}) }, dir, `${f.task}-${f.model}`)
      results.push(...rs)
      rows.push({ title: `${f.task} on ${f.model}`, note: `detail: "${f.prompt ?? ''}"${f.refs ? ' · references: face + character' : ''}`,
        inputs: [rel(f.sourceFile), ...(f.refs ? [rel(face), rel(character)] : [])], results: rs })
    }

    {
      // As Film Studio writes it (spec §4.2): words only, no picture numbers; Raccoon orders the pictures.
      const prompt = 'Mara stands at the wooden table in the kitchen, cutting vegetables.'
      const ways = [
        { way: 'a', shape: 'place', title: '(a) place: the place first' },
        { way: 'b', shape: 'canvas', title: '(b) canvas: an empty 16:9 canvas first (default)' },
        { way: 'c', shape: 'expand', title: '(c) expand: the character first, then expand' },
        // The keyframe every card under 16 GB makes (MEASURE_ONLY=shape-klein).
        { way: 'klein', shape: 'canvas', model: 'klein-edit', title: '(b) canvas on Klein Edit, the small-card keyframe' },
      ]
      for (const w of ways.filter((x) => !ONLY || ONLY.includes(`shape-${x.way}`) || (ONLY.includes('shape') && x.way !== 'klein'))) {
        const rs = (await render({ task: 'new', seed: 31, count: 3, aspect: FILM, shape: w.shape, ...(w.model ? { model: w.model } : {}),
          references: [{ file: kitchenUp, role: 'place' }, ...cast], prompt }, dir, `shape-${w.way}`)).map((r) => ({ ...r, way: w.way }))
        results.push(...rs)
        rows.push({ title: `Film shape ${w.title}`, note: prompt, inputs: [kitchen, face, character].map(rel), results: rs })
      }
    }

    for (const up of [characterUp, faceUp, kitchenUp, sceneUp]) {
      await fetch(`${API}/uploads`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: up }) })
    }
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(results, null, 2))
    fs.writeFileSync(path.join(dir, 'index.html'), contactSheet(rows))
    console.log(`contact sheet: ${path.join(dir, 'index.html')}`)
    expect(results.filter((r) => r.status !== 'done')).toEqual([])
  })
})
