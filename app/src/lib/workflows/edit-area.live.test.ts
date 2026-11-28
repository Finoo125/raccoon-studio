/**
 * Edit Image part 2, live: Click to select (core SAM 3) and area edits on every installed edit model.
 *   LIVE_RENDER=1 node_modules/.bin/vitest run src/lib/workflows/edit-area.live.test.ts
 * ComfyUI on :8188 (the repo's install). Contact sheets: <ComfyUI output>/edit-area/<date>/.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { liveEnv, freshSeed, renderGraph, rgb, meanLuma, channelSpread, structure } from './live-render'
import { workflows } from './index'
import { selectGraph, samCheckpoint } from './edit-select'
import { contextBox, type Box } from '@/lib/generation/mask-area'
import { EDIT_GROW_DEFAULT, EDIT_SOFT_DEFAULT } from './edit-area'
import { editPad } from './edit-tasks'
import type { GenerationParams } from '@/types/workflow'

const LIVE = process.env.LIVE_RENDER === '1'
const SEEDS = Number(process.env.EDIT_AREA_SEEDS ?? 3)
const W = 575, H = 840
const PIC = 'edit-area-viking.png'
const MASK = 'edit-area-mask.png'
const MARK: Box = { x: 200, y: 260, w: 240, h: 430 } // the chainmail tunic
const ffmpeg = (args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args])
const names = async (base: string, node: string, input: string) =>
  ((await fetch(`${base}/object_info/${node}`).then((r) => r.json()))?.[node]?.input?.required?.[input]?.[0] as string[]) ?? []
const has = (list: string[], file?: string) => !file || list.some((n) => n === file || n.replace(/\\/g, '/').endsWith('/' + file))

describe.skipIf(!LIVE)('Edit Image area edits — live', () => {
  const { base, outputDir, inputDir, repoRoot } = liveEnv()
  const sheetDir = path.join(outputDir, 'edit-area', new Date().toISOString().slice(0, 10))
  const pic = path.join(inputDir, PIC)

  beforeAll(() => {
    fs.mkdirSync(sheetDir, { recursive: true })
    ffmpeg(['-i', path.join(repoRoot, '.superpowers/mockups/edit-page/assets/vikingfull.jpg'), pic])
    ffmpeg(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}`, '-vf', `drawbox=x=${MARK.x}:y=${MARK.y}:w=${MARK.w}:h=${MARK.h}:color=white:t=fill`,
      '-frames:v', '1', path.join(inputDir, MASK)])
  })

  /** Run SAM 3 on the points; the fraction of the picture selected, and whether a pixel is in it. */
  async function select(ckpt: string, points: { x: number; y: number; positive: boolean }[], name: string) {
    const res = await fetch(`${base}/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: selectGraph(PIC, ckpt, points), client_id: 'raccoon-edit-area-live' }) })
    const { prompt_id, node_errors } = await res.json() as { prompt_id: string; node_errors?: object }
    expect(res.ok && Object.keys(node_errors ?? {}).length === 0, JSON.stringify(node_errors)).toBe(true)
    let img: { filename: string; subfolder?: string } | undefined
    for (let t = 0; t < 180 && !img; t++) {
      await new Promise((r) => setTimeout(r, 1000))
      const h = (await fetch(`${base}/history/${prompt_id}`).then((r) => r.json()))[prompt_id]
      if (h?.status?.status_str === 'error') throw new Error(`SAM 3 failed: ${JSON.stringify(h.status.messages?.at(-1))}`)
      img = h?.outputs?.['s:out']?.images?.[0]
    }
    expect(img, 'no mask came back').toBeTruthy()
    const file = path.join(repoRoot, 'comfyui/ComfyUI/temp', img!.subfolder ?? '', img!.filename)
    fs.copyFileSync(file, path.join(sheetDir, name))
    const g = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-']) as unknown as Buffer
    return { share: g.reduce((n, v) => n + (v > 127 ? 1 : 0), 0) / g.length, at: (x: number, y: number) => g[y * W + x] > 127 }
  }

  // Measured 2026-11-24 on sam3.1_multiplex_fp16: a click picks the whole object (the person, 63.5 %); Alt-click
  // points narrow it (chainmail top, 7 %). So the canvas re-runs SAM with every point of a selection, like
  // Photoshop's object selection, instead of stacking one mask per click.
  it('click to select: a click picks the object, Alt-clicks narrow it to the part', async () => {
    const ckpt = samCheckpoint(await names(base, 'CheckpointLoaderSimple', 'ckpt_name'))
    if (!ckpt) return console.log('[select] skipped: no SAM 3 checkpoint')
    const click = { x: 320, y: 450, positive: true }
    const whole = await select(ckpt, [click], 'select-click.png')
    const part = await select(ckpt, [click, { x: 300, y: 110, positive: false }, { x: 310, y: 780, positive: false }, { x: 120, y: 300, positive: false }], 'select-narrowed.png')
    console.log(`[select] ${ckpt}: one click ${(whole.share * 100).toFixed(1)}%, narrowed ${(part.share * 100).toFixed(1)}%`)
    expect(whole.at(click.x, click.y)).toBe(true)
    expect(whole.share).toBeGreaterThan(0.03)
    expect(whole.share).toBeLessThan(0.85)
    expect(part.at(click.x, click.y)).toBe(true)
    expect(part.at(300, 110)).toBe(false)
    expect(part.share).toBeLessThan(whole.share / 2)
  }, 5 * 60_000)

  // Plan 3b: New shape 16:9 on a portrait — the render comes back wide, and the new sides are drawn, not grey.
  it('expand: New shape 16:9 renders a wide picture with filled sides', async () => {
    const w = workflows.find((x) => x.id === 'qwen21-edit')!
    const unets = await names(base, 'UNETLoader', 'unet_name')
    if (!has(unets, w.baseModel)) return console.log('[expand] skipped: Qwen Edit not installed')
    const p = { ...w.defaultParams, prompt: 'snowy mountain landscape', seed: freshSeed(), width: W, height: H,
      qwenReferences: [PIC], editTask: 'new-shape', newShape: '16:9', detailer: false } as GenerationParams
    const { files, seconds } = await renderGraph(base, w.buildPrompt({ ...p, editPad: editPad(p, { w: W, h: H })! }), 'expand 16:9', outputDir)
    const [ow, oh] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', files[0]])
      .toString().trim().split(',').map(Number)
    // The left 15 % was flat 0.5 grey going in: its luma must now vary like a picture does.
    const strip = execFileSync('ffmpeg', ['-v', 'error', '-i', files[0], '-vf', `crop=iw*0.15:ih:0:0,scale=64:128`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])
    const mean = strip.reduce((a, v) => a + v, 0) / strip.length
    const sd = Math.sqrt(strip.reduce((a, v) => a + (v - mean) ** 2, 0) / strip.length)
    console.log(`[expand] ${ow}×${oh}, ${seconds.toFixed(1)} s, left strip sd ${sd.toFixed(1)}, structure ${structure(files[0]).toFixed(0)}`)
    fs.copyFileSync(files[0], path.join(sheetDir, 'expand-16x9.png'))
    expect(Math.abs(ow / oh - 1495 / 840) / (1495 / 840)).toBeLessThan(0.02)
    expect(sd, 'the new side stayed flat grey').toBeGreaterThan(12)
    expect(structure(files[0])).toBeGreaterThan(16)
  }, 10 * 60_000)

  for (const id of ['qwen21-edit', 'moss-edit', 'klein-edit', 'h3-image-edit']) {
    it(`area edit on ${id}: outside the mark is untouched, inside changes`, async () => {
      const w = workflows.find((x) => x.id === id)!
      const [unets, loras, clips] = await Promise.all([names(base, 'UNETLoader', 'unet_name'), names(base, 'LoraLoader', 'lora_name'), names(base, 'CLIPLoader', 'clip_name')])
      if (!has(unets, w.baseModel) || !has(loras, w.requiredLora) || !has(clips, w.enhancerFile)) return console.log(`[${id}] skipped: not installed`)
      const box = contextBox(MARK, { w: W, h: H })
      const orig = rgb(pic, W, H)
      const reach = EDIT_GROW_DEFAULT + 2 * EDIT_SOFT_DEFAULT
      const outside = (x: number, y: number) =>
        x < MARK.x - reach || x >= MARK.x + MARK.w + reach || y < MARK.y - reach || y >= MARK.y + MARK.h + reach
      const results: string[] = []
      for (let i = 0; i < SEEDS; i++) {
        const seed = freshSeed() + i
        const params = {
          ...w.defaultParams, prompt: 'Make the tunic red leather', seed, width: W, height: H,
          qwenReferences: [PIC], editWhere: 'area', editMask: MASK, editBox: box, detailer: false,
          ...(w.enhancerFile ? { enhancerFile: w.enhancerFile } : {}),
        } as GenerationParams
        const { files, seconds } = await renderGraph(base, w.buildPrompt(params), `${id}#${seed}`, outputDir)
        const out = files[0]
        const px = rgb(out, W, H)
        let maxOut = 0, inSum = 0, inN = 0
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const o = (y * W + x) * 3
          const d = Math.max(Math.abs(px[o] - orig[o]), Math.abs(px[o + 1] - orig[o + 1]), Math.abs(px[o + 2] - orig[o + 2]))
          if (outside(x, y)) maxOut = Math.max(maxOut, d)
          else if (x >= MARK.x && x < MARK.x + MARK.w && y >= MARK.y && y < MARK.y + MARK.h) { inSum += d; inN++ }
        }
        const s = structure(out)
        console.log(`[${id}] seed ${seed}: ${seconds.toFixed(1)} s, outside max ${maxOut}, inside mean ${(inSum / inN).toFixed(1)}, luma ${meanLuma(px).toFixed(0)}, spread ${channelSpread(px).toFixed(0)}, structure ${s.toFixed(0)}`)
        expect(maxOut, 'a pixel outside the mark changed').toBeLessThanOrEqual(1)
        expect(inSum / inN, 'the marked area did not change').toBeGreaterThan(8)
        expect(meanLuma(px)).toBeGreaterThan(20)
        expect(channelSpread(px)).toBeLessThan(90)
        expect(s).toBeGreaterThan(16)
        results.push(out)
      }
      const inputs = [pic, ...results].flatMap((f) => ['-i', f])
      const scale = [pic, ...results].map((_, i) => `[${i}]scale=-2:600[v${i}]`).join(';')
      ffmpeg([...inputs, '-filter_complex', `${scale};${[pic, ...results].map((_, i) => `[v${i}]`).join('')}hstack=inputs=${results.length + 1}`, path.join(sheetDir, `${id}.png`)])
    }, 30 * 60_000)
  }
})
