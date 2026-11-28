/**
 * LIVE — MOSS Image and MOSS Edit end to end, through the production builders
 * (the registry's wrapped copies, so Expert / tiled-VAE wrapping is real).
 *
 *   cd app
 *   LIVE_RENDER=1 node_modules/.bin/vitest run src/lib/workflows/moss.live.test.ts
 *
 * Every render is scored: mean luma (black frame), channel spread (rainbow
 * corruption) and large-scale structure (grey texture). MOSS's warm, saturated
 * renders reach a spread of 59–81 with nothing wrong in them (decision run,
 * 2026-11-14), so its bound is 90, not Krea2's 60.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { workflows } from './index'
import { liveEnv, renderGraph, rgb, meanLuma, channelSpread, structure, freshSeed } from './live-render'
import type { GenerationParams } from '@/types/workflow'

const LIVE = process.env.LIVE_RENDER === '1'
const FACE = process.env.LIVE_FACE ?? 'swap-live-face.png'
const PROMPT = 'photograph of a muscular female bodybuilder flexing her biceps in a gritty gym, chalk dust, harsh overhead light, sweat on defined deltoids and abs, 50mm'

describe.skipIf(!LIVE)('MOSS — live', () => {
  const { base, outputDir, inputDir } = liveEnv()
  const seed = freshSeed()
  const preset = (id: string) => workflows.find((w) => w.id === id)!
  const p = (id: string, over: Partial<GenerationParams>): GenerationParams =>
    ({ ...preset(id).defaultParams, prompt: PROMPT, width: 832, height: 1216, seed, upscale: false, detailer: false, ...over } as GenerationParams)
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
    expect(spread, `${label} reads as corrupted`).toBeLessThan(90)
    expect(shape, `${label} has no picture in it (grey texture)`).toBeGreaterThan(20)
    return files[0]
  }

  beforeAll(async () => {
    console.log(`seed ${seed}`)
    const ok = await fetch(`${base}/system_stats`).then((r) => r.ok).catch(() => false)
    if (!ok) throw new Error(`ComfyUI is not answering on ${base}`)
  })

  it('text-to-image', () => check('moss/t2i', 'moss', p('moss', {})), 20 * 60_000)
  it('HiRes fix + detailer', () => check('moss/hires+det', 'moss', p('moss', { upscale: true, detailer: true })), 20 * 60_000)
  it('Turbo (DMD LoRA), HiRes fix + detailer', () => check('moss-turbo/hires+det', 'moss-turbo', p('moss-turbo', { upscale: true, detailer: true })), 20 * 60_000)
  it('img2img', async () => {
    const src = toInput(await check('moss/i2i-src', 'moss', p('moss', { seed: seed + 11 })))
    await check('moss/img2img', 'moss', p('moss', { baseImage: src, editMode: 'img2img', denoise: 0.55 }))
  }, 30 * 60_000)
  it('enhancer on', () => check('moss/enhancer', 'moss', p('moss', { prompt: 'a bodybuilder in a gym', promptEnhancer: true })), 20 * 60_000)

  it('face swap, then a plain render must not come back black', async () => {
    // The probe every family gets since Krea2's poisoned-session bug (krea2.ts).
    await check('moss/swap', 'moss', p('moss', { faceSwap: true, inputImage: FACE }))
    await check('moss/after-swap', 'moss', p('moss', { seed: seed + 3 }))
  }, 30 * 60_000)

  it('edit with two pictures', async () => {
    const person = toInput(await check('moss-edit/src', 'moss', p('moss', { seed: seed + 21 })))
    await check('moss-edit/two', 'moss-edit', p('moss-edit', {
      prompt: 'Change only her sports bra to a red leather jacket. Keep the character, face, hair, pose, background and composition unchanged.',
      qwenReferences: [person, FACE],
    }))
  }, 30 * 60_000)
})
