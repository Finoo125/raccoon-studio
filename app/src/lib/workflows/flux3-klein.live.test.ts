/**
 * LIVE — FLUX 3 Klein and Klein Edit end to end, through the production
 * builders (the registry's wrapped copies).
 *
 *   cd app
 *   LIVE_RENDER=1 node_modules/.bin/vitest run src/lib/workflows/flux3-klein.live.test.ts
 *
 * Scored like every family: luma, channel spread, structure. No face-swap leg:
 * Klein never swaps (licence, flux3-klein.ts). The upsampler legs need its file.
 *
 * ⚠️ A failing "upsampler on" leg with structure < 10 is a known intermittent bug,
 * not this code: a ComfyUI process can turn bad and from then on render
 * undenoised texture for every prompt of 320+ padded tokens (upsampler captions
 * are ~300), any seed, `/free` no help. Restart ComfyUI and run again. Spec
 * 2026-11-14-image-models-and-edit-page-design.md, part 3, "Intermittent texture".
 */
import { describe, it, expect, beforeAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { workflows } from './index'
import { KLEIN_UPSAMPLER } from './flux3-klein'
import { liveEnv, renderGraph, rgb, meanLuma, channelSpread, structure, freshSeed } from './live-render'
import type { GenerationParams } from '@/types/workflow'

const LIVE = process.env.LIVE_RENDER === '1'
const FACE = process.env.LIVE_FACE ?? 'swap-live-face.png'
const PROMPT = 'photograph of a muscular female bodybuilder flexing her biceps in a gritty gym, chalk dust, harsh overhead light, sweat on defined deltoids and abs, 50mm'

describe.skipIf(!LIVE)('FLUX 3 Klein — live', () => {
  const { base, outputDir, inputDir } = liveEnv()
  const seed = freshSeed()
  const preset = (id: string) => workflows.find((w) => w.id === id)!
  const p = (id: string, over: Partial<GenerationParams>): GenerationParams =>
    ({ ...preset(id).defaultParams, prompt: PROMPT, width: 832, height: 1216, seed, upscale: false, detailer: false, promptEnhancer: false, ...over } as GenerationParams)
  const up = { promptEnhancer: true, enhancerFile: KLEIN_UPSAMPLER }
  const toInput = (file: string) => {
    const name = path.basename(file)
    fs.copyFileSync(file, path.join(inputDir, name))
    return name
  }

  async function check(label: string, id: string, params: GenerationParams) {
    const { files, seconds } = await renderGraph(base, preset(id).buildPrompt(params), label, outputDir)
    expect(files.length, `${label}: no image saved`).toBeGreaterThan(0)
    const px = rgb(files[0])
    const luma = meanLuma(px), spread = channelSpread(px), shape = structure(files[0])
    console.log(`  ${label}: ${seconds.toFixed(1)}s luma ${luma.toFixed(1)} spread ${spread.toFixed(1)} structure ${shape.toFixed(1)}  ${files[0]}`)
    expect(luma, `${label} is a black frame`).toBeGreaterThan(10)
    expect(spread, `${label} reads as corrupted`).toBeLessThan(60)
    expect(shape, `${label} has no picture in it (grey texture)`).toBeGreaterThan(20)
    return files[0]
  }

  beforeAll(async () => {
    console.log(`seed ${seed}`)
    const ok = await fetch(`${base}/system_stats`).then((r) => r.ok).catch(() => false)
    if (!ok) throw new Error(`ComfyUI is not answering on ${base}`)
  })

  it('text-to-image', () => check('klein/t2i', 'klein', p('klein', {})), 20 * 60_000)
  it('HiRes fix + detailer', () => check('klein/hires+det', 'klein', p('klein', { upscale: true, detailer: true })), 20 * 60_000)
  it('img2img', async () => {
    const src = toInput(await check('klein/i2i-src', 'klein', p('klein', { seed: seed + 11 })))
    await check('klein/img2img', 'klein', p('klein', { baseImage: src, editMode: 'img2img', denoise: 0.55 }))
  }, 30 * 60_000)
  it('upsampler on', () => check('klein/upsampler', 'klein', p('klein', { prompt: 'a bodybuilder in a gym', ...up })), 20 * 60_000)

  it('edit with two pictures, upsampler on', async () => {
    const person = toInput(await check('klein-edit/src', 'klein', p('klein', { seed: seed + 21 })))
    await check('klein-edit/two', 'klein-edit', p('klein-edit', {
      prompt: 'put a red leather jacket on her, keep her face and pose',
      qwenReferences: [person, FACE],
      ...up,
    }))
  }, 30 * 60_000)
})
