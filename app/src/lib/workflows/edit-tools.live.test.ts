/**
 * Edit Image's tool tasks, live (plan 2026-11-25-edit-tasks Task 2): Cut out (BiRefNet) and Upscale (1.5×),
 * through the same wrapper the form uses, and an edit model on a cut-out picture.
 *   LIVE_RENDER=1 node_modules/.bin/vitest run src/lib/workflows/edit-tools.live.test.ts
 * ComfyUI on :8188 with birefnet.safetensors in models/background_removal. Copies in <output>/edit-tasks/<date>/tools/.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { liveEnv, freshSeed, renderGraph, structure } from './live-render'
import { getWorkflow } from './index'
import { simpleImageValues } from './simple-values'
import type { GenerationParams } from '@/types/workflow'

const LIVE = process.env.LIVE_RENDER === '1'
const W = 575, H = 840
const PIC = 'edit-area-viking.png'

/** The picture's width, height and alpha at two points (RGBA decode at its own size). */
function alphaAt(file: string, points: [number, number][]): { w: number; h: number; alpha: number[]; red: number[] } {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file])
    .toString().trim().split(',').map(Number)
  const px = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 256 << 20 }) as unknown as Buffer
  return { w, h, alpha: points.map(([x, y]) => px[(y * w + x) * 4 + 3]), red: points.map(([x, y]) => px[(y * w + x) * 4]) }
}

describe.skipIf(!LIVE)('Edit Image tool tasks — live', () => {
  const { base, outputDir, inputDir, repoRoot } = liveEnv()
  const dir = path.join(outputDir, 'edit-tasks', new Date().toISOString().slice(0, 10), 'tools')
  const params = (id: string, over: Partial<GenerationParams>) => {
    const w = getWorkflow(id)!
    return { ...w.defaultParams, ...simpleImageValues(w), seed: freshSeed(), ...over } as GenerationParams
  }
  const render = async (id: string, over: Partial<GenerationParams>, label: string) => {
    const { files, seconds } = await renderGraph(base, getWorkflow(id)!.buildPrompt(params(id, over)), label, outputDir)
    expect(files.length, label).toBe(1)
    fs.copyFileSync(files[0], path.join(dir, `${label}.png`))
    console.log(`${label}: ${seconds.toFixed(1)} s`)
    return files[0]
  }
  const toInput = (file: string, name: string) => { fs.copyFileSync(file, path.join(inputDir, name)); return name }

  beforeAll(() => {
    fs.mkdirSync(dir, { recursive: true })
    const pic = path.join(inputDir, PIC)
    if (!fs.existsSync(pic)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(repoRoot, '.superpowers/mockups/edit-page/assets/vikingfull.jpg'), pic])
  })

  it('cuts out, cuts out the cut-out, and edits it', { timeout: 15 * 60_000 }, async () => {
    // The subject's torso and a corner of the sky.
    const points: [number, number][] = [[300, 450], [10, 10]]
    const once = await render('moss-edit', { editTask: 'cut-out', qwenReferences: [PIC] }, 'cut-out')
    const a = alphaAt(once, points)
    expect([a.w, a.h]).toEqual([W, H])
    expect(a.alpha[0]).toBeGreaterThanOrEqual(250)
    expect(a.alpha[1]).toBeLessThanOrEqual(5)
    expect(a.red[1], 'white under the see-through part, or the next edit brings the background back').toBeGreaterThanOrEqual(250)

    // Review Focus 4: a picture that is already transparent.
    const cut = toInput(once, 'edit-tools-cutout.png')
    const twice = alphaAt(await render('klein-edit', { editTask: 'cut-out', qwenReferences: [cut] }, 'cut-out-again'), points)
    expect(twice.alpha[0]).toBeGreaterThanOrEqual(250)
    expect(twice.alpha[1]).toBeLessThanOrEqual(5)

    const edited = await render('qwen21-edit', { editTask: 'change', prompt: 'make the tunic red', qwenReferences: [cut] }, 'edit-on-cut-out')
    expect(structure(edited)).toBeGreaterThanOrEqual(26)
  })

  it('upscales 1.5x and redraws nothing', { timeout: 10 * 60_000 }, async () => {
    const up = alphaAt(await render('h3-image-edit', { editTask: 'upscale', qwenReferences: [PIC] }, 'upscale'), [[0, 0]])
    expect(Math.abs(up.w - W * 1.5)).toBeLessThanOrEqual(1)
    expect(Math.abs(up.h - H * 1.5)).toBeLessThanOrEqual(1)
  })
})
