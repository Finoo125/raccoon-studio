/**
 * LIVE — MiniMax H3 Image (generate + edit) end to end, through the
 * production builders (the registry's wrapped copies).
 *
 *   cd app
 *   LIVE_RENDER=1 node_modules/.bin/vitest run src/lib/workflows/h3-image.live.test.ts
 *
 * Run it on a freshly started ComfyUI. Every render is scored: mean luma (black
 * frame), channel spread (rainbow corruption) and large-scale structure (grey
 * texture). The detailer and swap legs follow each preset's own flags, which the
 * part 4 decision run set (spec part 4, "Measured").
 */
import { describe, it, expect, beforeAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { workflows } from './index'
import { H3_IMAGE_PE } from './h3-image'
import { liveEnv, renderGraph, rgb, meanLuma, channelSpread, structure, freshSeed } from './live-render'
import type { GenerationParams } from '@/types/workflow'

const LIVE = process.env.LIVE_RENDER === '1'
const FACE = process.env.LIVE_FACE ?? 'swap-live-face.png'
const PROMPT = 'photograph of a muscular female bodybuilder flexing her biceps in a gritty gym, chalk dust, harsh overhead light, sweat on defined deltoids and abs, 50mm'
const FAMILIES = [
  { id: 'h3-image', edit: 'h3-image-edit', enhancerFile: H3_IMAGE_PE },
]

describe.skipIf(!LIVE)('MiniMax H3 image — live', () => {
  const { base, outputDir, inputDir } = liveEnv()
  const seed = freshSeed()
  const preset = (id: string) => workflows.find((w) => w.id === id)!
  const p = (id: string, over: Partial<GenerationParams>): GenerationParams =>
    ({ ...preset(id).defaultParams, prompt: PROMPT, seed, detailer: false, promptEnhancer: false, ...over } as GenerationParams)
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

  for (const f of FAMILIES) {
    it(`${f.id}: text-to-image`, () => check(`${f.id}/t2i`, f.id, p(f.id, {})), 30 * 60_000)

    it.runIf(preset(f.id).supportsDetailer)(`${f.id}: face detailer`, () => check(`${f.id}/detailer`, f.id, p(f.id, { detailer: true, seed: seed + 1 })), 30 * 60_000)

    it.runIf(preset(f.id).supportsInputImage)(`${f.id}: face swap, then a plain render must not come back black`, async () => {
      // The probe every family gets since Krea2's poisoned-session bug (krea2.ts).
      await check(`${f.id}/swap`, f.id, p(f.id, { faceSwap: true, inputImage: FACE, seed: seed + 2 }))
      await check(`${f.id}/after-swap`, f.id, p(f.id, { seed: seed + 3 }))
    }, 30 * 60_000)

    it(`${f.id}: enhancer on`, () => check(`${f.id}/enhancer`, f.id, p(f.id, { prompt: 'a bodybuilder in a gym', promptEnhancer: true, enhancerFile: f.enhancerFile, seed: seed + 4 })), 30 * 60_000)

    it(`${f.edit}: edit with two pictures`, async () => {
      const person = toInput(await check(`${f.edit}/src`, f.id, p(f.id, { seed: seed + 21 })))
      await check(`${f.edit}/two`, f.edit, p(f.edit, {
        prompt: 'Change only her sports bra to the red leather jacket style of <Picture 2>. Keep her face, hair, pose and the gym unchanged.',
        qwenReferences: [person, FACE],
        promptEnhancer: true,
        enhancerFile: f.enhancerFile,
      }))
    }, 30 * 60_000)
  }
})
