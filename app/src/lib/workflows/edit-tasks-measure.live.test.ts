/**
 * Edit Image's one-click tasks, measured for the owner to judge (plan 2026-11-25-edit-tasks Task 5): every
 * (task, model) pair offered without a measurement yet, 3 seeds each, and (plan 3b) every setting of Expand / New
 * shape, Relight and Camera angle. Through the
 * same render wrapper the form uses (the task composes its instruction).
 *   LIVE_RENDER=1 node_modules/.bin/vitest run src/lib/workflows/edit-tasks-measure.live.test.ts
 * ComfyUI on :8188. Writes the pictures, `index.html` (contact sheet) and `results.json` to
 * <ComfyUI output>/edit-tasks/<date>/; fixtures stay in ComfyUI's input/. MEASURE_ONLY=<task,…> re-runs groups
 * (3b: "expand-settings", "relight-controls", "camera-controls"; ≈246 renders, ~1.5 h on the 5090).
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { liveEnv, renderGraph, rgb, meanLuma, channelSpread, structure } from './live-render'
import { getWorkflow } from './index'
import { simpleImageValues } from './simple-values'
import {
  CAMERA_DEFAULT, EXPAND_BY, NEW_SHAPES, RELIGHT_DEFAULT, RELIGHT_FROM, cameraWords, editPad, editTaskById, editTaskPrompt, relightWords,
  type EditModelId, type EditTaskId, type Pad,
} from './edit-tasks'
import { contextBox, type Box } from '@/lib/generation/mask-area'
import type { GenerationParams } from '@/types/workflow'

const LIVE = process.env.LIVE_RENDER === '1'
const ONLY = process.env.MEASURE_ONLY?.split(',')
const SEEDS = [21, 22, 23]
const W = 575, H = 840
const PIC = 'edit-area-viking.png'
const TEXT_PIC = 'edit-tasks-text.png'
const OUTFIT_PIC = 'edit-tasks-outfit.png'
const BLADE_MASK = 'edit-tasks-blade-mask.png'
const BLADE: Box = { x: 350, y: 0, w: 170, h: 215 } // the axe blade, top right
const EXPAND_WORDS = 'snowy mountain landscape'

/** Fixed steer words, so runs compare (plan Task 5). */
const WORDS: Partial<Record<EditTaskId, string>> = {
  change: 'make the tunic red leather', relight: 'warm evening light from the left', weather: 'night, heavy rain',
  angle: 'seen from a low angle at her side', framing: 'much closer: a medium close-up of her',
  // Run 1's "a snowy mountain pass at dusk" was too close to the original to show anything (owner 2026-11-25).
  'new-background': 'a neon-lit city street at night', 'colour-palette': 'teal and orange film look', 'remove-object': 'the axe blade',
}
const ALL: EditModelId[] = ['qwen21-edit', 'moss-edit', 'klein-edit', 'h3-image-edit']
/** The pairs not measured before (plan Task 1's table, "measure"), and Change with Keep the rest on Klein and H3. */
const PAIRS: [EditTaskId, EditModelId[]][] = [
  ['change', ['klein-edit', 'h3-image-edit']],
  ['outfit', ALL],
  ['face-closeup', ['qwen21-edit', 'h3-image-edit']],
  ['sheet', ['h3-image-edit']],
  ['smooth-skin', ALL],
  ['new-background', ALL],
  ['relight', ['qwen21-edit', 'moss-edit', 'h3-image-edit']],
  ['weather', ['qwen21-edit', 'moss-edit', 'h3-image-edit']],
  ['angle', ['qwen21-edit', 'h3-image-edit']],
  ['framing', ['qwen21-edit', 'h3-image-edit']],
  ['colour-palette', ALL],
  ['remove-object', ALL],
  ['remove-text', ALL],
]

interface Result { row: string; seed: number; file?: string; width?: number; height?: number; seconds?: number
  luma?: number; spread?: number; structure?: number; outsideMax?: number; drift?: number; error?: string }

const ffmpeg = (args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args])
const size = (file: string) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file])
  .toString().trim().split(',').map(Number) as [number, number]

/** Largest per-pixel difference outside the blade box grown by the soft edge (8 + 12 px) and 14 px of slack. */
function outsideMax(a: string, b: string): number {
  const pa = rgb(a, W, H), pb = rgb(b, W, H), m = 34
  let max = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x >= BLADE.x - m && x < BLADE.x + BLADE.w + m && y >= BLADE.y - m && y < BLADE.y + BLADE.h + m) continue
    const o = (y * W + x) * 3
    max = Math.max(max, Math.abs(pa[o] - pb[o]), Math.abs(pa[o + 1] - pb[o + 1]), Math.abs(pa[o + 2] - pb[o + 2]))
  }
  return max
}

/** Expand / New shape: mean |grey difference| (64 × 64) between the original and the result's centre, where the original sat. */
function centreDrift(orig: string, result: string, pad: Pad): number {
  const [ow, oh] = size(result)
  const sx = ow / (W + pad.left + pad.right), sy = oh / (H + pad.top + pad.bottom)
  const grey = (f: string, vf: string) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])
  const a = grey(orig, 'scale=64:64')
  const b = grey(result, `crop=${Math.round(W * sx)}:${Math.round(H * sy)}:${Math.round(pad.left * sx)}:${Math.round(pad.top * sy)},scale=64:64`)
  return a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length
}

function contactSheet(rows: { title: string; note: string; inputs: string[]; results: Result[] }[]): string {
  const cell = (src: string, caption: string) =>
    `<figure><a href="${src}"><img src="${src}" loading="lazy"></a><figcaption>${caption}</figcaption></figure>`
  const caption = (r: Result) => [`seed ${r.seed}`, `${r.width}×${r.height}`, `${r.seconds?.toFixed(0)} s`, `luma ${r.luma?.toFixed(0)}`,
    `spread ${r.spread?.toFixed(0)}`, `structure ${r.structure?.toFixed(0)}`, ...(r.outsideMax !== undefined ? [`outside max ${r.outsideMax}`] : []),
    ...(r.drift !== undefined ? [`centre drift ${r.drift.toFixed(1)}`] : [])].join(' · ')
  const body = rows.map((row) => `<section><h2>${row.title}</h2><p>${row.note}</p><div class="row">${
    row.inputs.map((i) => cell(i, `input: ${i}`)).join('')}<span class="sep"></span>${
    row.results.map((r) => r.file ? cell(r.file, caption(r)) : `<figure class="err">seed ${r.seed}: ${r.error}</figure>`).join('')}</div></section>`).join('\n')
  return `<!doctype html><meta charset="utf-8"><title>Edit Image tasks measure</title><style>
body{background:#141414;color:#ddd;font:14px system-ui;margin:16px}h2{margin:24px 0 4px;font-size:16px}p{margin:0 0 8px;color:#999}
.row{display:flex;gap:8px;align-items:flex-start;overflow-x:auto}figure{margin:0;flex:0 0 auto}img{height:300px;display:block;border:1px solid #333}
figcaption{font-size:12px;color:#aaa;max-width:300px}.sep{width:2px;align-self:stretch;background:#555}.err{color:#f77;width:200px}</style>
<h1>Edit Image one-click tasks</h1><p>Judge each row: the task visibly happened, the person still matches by eye, nothing else changed that should not, no garbage.
A row that fails is greyed for that model (or reworded once and measured again).</p>
${body}`
}

describe.skipIf(!LIVE)('Edit Image tasks, measured', () => {
  it('renders every pair and every setting', { timeout: 240 * 60_000 }, async () => {
    const { base, outputDir, inputDir, repoRoot } = liveEnv()
    // MEASURE_OUT keeps a re-run beside the first contact sheet instead of over it.
    const dir = process.env.MEASURE_OUT ?? path.join(outputDir, 'edit-tasks', new Date().toISOString().slice(0, 10))
    fs.mkdirSync(dir, { recursive: true })
    const input = (name: string) => path.join(inputDir, name)
    const keep = (name: string) => { fs.copyFileSync(input(name), path.join(dir, name)); return name }

    // Fixtures, made once.
    if (!fs.existsSync(input(PIC))) ffmpeg(['-i', path.join(repoRoot, '.superpowers/mockups/edit-page/assets/vikingfull.jpg'), input(PIC)])
    if (!fs.existsSync(input(TEXT_PIC))) {
      // Run from the fonts folder: a drive colon in fontfile= is eaten by ffmpeg's filter parser on Windows.
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', input(PIC), '-vf', [
        `drawtext=fontfile=arialbd.ttf:text='VALHALLA BREWING':fontsize=34:fontcolor=white:box=1:boxcolor=0x5a3a1a:boxborderw=12:x=40:y=700`,
        `drawtext=fontfile=arial.ttf:text='© SAMPLE':fontsize=40:fontcolor=white@0.55:x=w-tw-20:y=h-th-20`,
      ].join(','), input(TEXT_PIC)], { cwd: 'C:/Windows/Fonts' })
    }
    if (!fs.existsSync(input(OUTFIT_PIC))) {
      const z = getWorkflow('z-image-turbo')!
      const { files } = await renderGraph(base, z.buildPrompt({ ...z.defaultParams, ...simpleImageValues(z), seed: 11, width: 832, height: 1216,
        prompt: 'product photo of a red leather biker jacket and black jeans laid out flat on a plain white background, no person' } as GenerationParams), 'outfit fixture', outputDir)
      fs.copyFileSync(files[0], input(OUTFIT_PIC))
    }
    if (!fs.existsSync(input(BLADE_MASK))) {
      ffmpeg(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}`, '-vf', `drawbox=x=${BLADE.x}:y=${BLADE.y}:w=${BLADE.w}:h=${BLADE.h}:color=white:t=fill`,
        '-frames:v', '1', input(BLADE_MASK)])
    }
    for (const f of [PIC, TEXT_PIC, OUTFIT_PIC, BLADE_MASK]) keep(f)

    const results: Result[] = []
    const rows: Parameters<typeof contactSheet>[0] = []
    async function measure(row: string, model: string, params: Partial<GenerationParams>, source: string) {
      const w = getWorkflow(model)!
      const out: Result[] = []
      for (const seed of SEEDS) {
        const r: Result = { row, seed }
        try {
          const g = w.buildPrompt({ ...w.defaultParams, ...simpleImageValues(w), ...params, seed } as GenerationParams)
          const { files, seconds } = await renderGraph(base, g, `${row} ${seed}`, outputDir)
          const file = `${row}-${seed}.png`
          fs.copyFileSync(files[0], path.join(dir, file))
          const px = rgb(files[0])
          const [width, height] = size(files[0])
          Object.assign(r, { file, width, height, seconds, luma: meanLuma(px), spread: channelSpread(px), structure: structure(files[0]) })
          if (params.editTask === 'remove-object') r.outsideMax = outsideMax(input(source), files[0])
        } catch (e) {
          r.error = e instanceof Error ? e.message.slice(0, 300) : String(e)
        }
        console.log(`${row} seed ${seed}: ${r.error ?? `${r.width}×${r.height}, ${r.seconds?.toFixed(1)} s, luma ${r.luma?.toFixed(0)}, structure ${r.structure?.toFixed(0)}`}`)
        out.push(r)
      }
      results.push(...out)
      return out
    }

    // Model-major, so each model loads once.
    const plan: { task: EditTaskId; model: EditModelId }[] = []
    for (const model of ALL) for (const [task, models] of PAIRS) if (models.includes(model) && (!ONLY || ONLY.includes(task))) plan.push({ task, model })
    const byRow = new Map<string, { title: string; note: string; inputs: string[]; results: Result[] }>()
    for (const { task, model } of plan) {
      const t = editTaskById(task)
      const source = task === 'remove-text' ? TEXT_PIC : PIC
      const pictures = task === 'outfit' ? [source, OUTFIT_PIC] : [source]
      const area = task === 'remove-object'
        ? { editWhere: 'area' as const, editMask: BLADE_MASK, editBox: contextBox(BLADE, { w: W, h: H }) }
        : { editWhere: 'whole' as const }
      const row = `${task}-${model}`
      const rs = await measure(row, model, { editTask: task, prompt: WORDS[task] ?? '', qwenReferences: pictures, ...area }, source)
      byRow.set(row, { title: `${t.label} on ${model}`, note: `words: "${WORDS[task] ?? ''}"`, inputs: pictures, results: rs })
    }
    for (const [task] of PAIRS) for (const model of ALL) { const r = byRow.get(`${task}-${model}`); if (r) rows.push(r) }

    // Plan 3b: every setting of Expand / New shape, Relight and Camera angle, on every model that offers it.
    // Model-major, so each model loads once; MEASURE_ONLY=expand-settings,relight-controls,camera-controls.
    const allSettings: { group: string; models: EditModelId[]; rows: { id: string; title: string; params: Partial<GenerationParams> }[] }[] = [
      { group: 'expand-settings', models: ['qwen21-edit', 'klein-edit', 'h3-image-edit'], rows: [
        ...EXPAND_BY.map((by) => ({ id: `expand-${by}`, title: `Expand ${by} %`, params: { editTask: 'expand' as const, expandBy: by } })),
        ...NEW_SHAPES.map((s) => ({ id: `shape-${s.replace(':', 'x')}`, title: `New shape ${s}`, params: { editTask: 'new-shape' as const, newShape: s } })),
      ] },
      { group: 'relight-controls', models: ['qwen21-edit', 'klein-edit', 'h3-image-edit'], rows: [
        ...RELIGHT_FROM.map((from) => ({ ...RELIGHT_DEFAULT, from })),
        ...(['daylight', 'blue', 'neon'] as const).map((colour) => ({ ...RELIGHT_DEFAULT, colour })),
        ...(['soft', 'hard'] as const).map((strength) => ({ ...RELIGHT_DEFAULT, strength })),
      ].map((r) => ({ id: `relight-${r.from}-${r.colour}-${r.strength}`, title: relightWords(r), params: { editTask: 'relight' as const, editRelight: r } })) },
      { group: 'camera-controls', models: ['qwen21-edit', 'klein-edit'], rows: [
        ...([45, 90, 135, 180, -45, -90, -135] as const).map((turn) => ({ ...CAMERA_DEFAULT, turn })),
        ...(['below', 'above'] as const).map((height) => ({ ...CAMERA_DEFAULT, height })),
        ...(['closer', 'farther'] as const).map((distance) => ({ ...CAMERA_DEFAULT, distance })),
      ].map((c) => ({ id: `camera-${c.turn}-${c.height}-${c.distance}`, title: cameraWords(c), params: { editTask: 'angle' as const, editCamera: c } })) },
    ]
    const settings = allSettings.filter((s) => !ONLY || ONLY.includes(s.group))
    const settingRows = new Map<string, { title: string; note: string; inputs: string[]; results: Result[] }>()
    for (const model of ALL) for (const s of settings) {
      if (!s.models.includes(model)) continue
      for (const r of s.rows) {
        const words = s.group === 'expand-settings' ? EXPAND_WORDS : ''
        const p = { ...r.params, prompt: words, qwenReferences: [PIC], editWhere: 'whole' as const }
        const pad = editPad(p, { w: W, h: H }) ?? undefined
        const row = `${r.id}-${model}`
        const rs = await measure(row, model, { ...p, editPad: pad }, PIC)
        if (pad) for (const x of rs) if (x.file) x.drift = centreDrift(input(PIC), path.join(dir, x.file), pad)
        settingRows.set(row, { title: `${r.title} — ${model}`, note: `prompt: "${editTaskPrompt(p)}"`, inputs: [PIC], results: rs })
      }
    }
    for (const s of settings) for (const r of s.rows) for (const model of ALL) { const x = settingRows.get(`${r.id}-${model}`); if (x) rows.push(x) }

    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(results, null, 2))
    fs.writeFileSync(path.join(dir, 'index.html'), contactSheet(rows))
    console.log(`contact sheet: ${path.join(dir, 'index.html')}`)
    // Health only (judging is the owner's): rendered, not black or blown out, not undenoised texture.
    // A colour palette is saturated on purpose: the spread bound (DynamicVRAM corruption) does not apply to it.
    const sick = results.filter((r) => r.error || r.luma! < 15 || r.luma! > 240 || r.structure! < 16
      || (r.spread! >= 90 && !r.row.startsWith('colour-palette')))
    expect(sick.map((r) => `${r.row} ${r.seed}: ${r.error ?? `luma ${r.luma?.toFixed(0)} structure ${r.structure?.toFixed(0)} spread ${r.spread?.toFixed(0)}`}`)).toEqual([])
  })
})
