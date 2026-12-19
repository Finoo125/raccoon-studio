import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import type { ComfyUIPrompt } from '@/types/comfyui'
import {
  abDistance, audioCorrelation, boxOf, detectGraph, framesIdentical, iou, labOf, meanRgbInside, pearson, rgbDistance, shareInside,
} from './edit-new-tasks-measure'

describe('mask measures', () => {
  it('shareInside is the share of the mark the mask covers', () => {
    const mark = new Uint8Array(16).fill(0)
    for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) mark[i] = 255
    const mask = new Uint8Array(16).fill(0)
    for (const i of [0, 1, 2, 3, 4, 5, 12]) mask[i] = 255
    expect(shareInside(mask, mark)).toBe(0.75)
    expect(shareInside(mask, new Uint8Array(16))).toBe(0)
  })

  it('boxOf finds the block and iou compares boxes', () => {
    const w = 8, h = 6
    const g = new Uint8Array(w * h)
    for (let y = 1; y <= 3; y++) for (let x = 2; x <= 5; x++) g[y * w + x] = 255
    const b = boxOf(g, w, h)
    expect(b).toEqual({ x: 2, y: 1, w: 4, h: 3 })
    expect(boxOf(new Uint8Array(w * h), w, h)).toBeNull()
    expect(iou(b, b)).toBe(1)
    expect(iou(b, { x: 7, y: 5, w: 1, h: 1 })).toBe(0)
    expect(iou(null, b)).toBe(0)
  })

  it('pearson', () => {
    expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1)
    expect(pearson([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1)
    expect(pearson([1, 1], [1, 2])).toBe(0)
  })

  it('meanRgbInside and rgbDistance', () => {
    expect(meanRgbInside(Buffer.from([255, 0, 0, 0, 0, 255]), new Uint8Array([255, 0]))).toEqual([255, 0, 0])
    expect(meanRgbInside(Buffer.from([255, 0, 0]), new Uint8Array([0]))).toBeNull()
    expect(rgbDistance([0, 0, 0], [3, 4, 0])).toBe(5)
  })

  it('labOf and abDistance: hue and saturation, not lightness', () => {
    const red = labOf([255, 0, 0])
    expect(red[0]).toBeCloseTo(53.24, 1); expect(red[1]).toBeCloseTo(80.09, 1); expect(red[2]).toBeCloseTo(67.2, 1)
    expect(labOf([255, 255, 255]).map((v) => Math.round(v))).toEqual([100, 0, 0])
    expect(abDistance([128, 128, 128], [40, 40, 40])).toBeLessThan(0.01)
    expect(abDistance([255, 0, 0], [0, 0, 255])).toBeGreaterThan(100)
  })
})

describe('detectGraph', () => {
  it('asks SAM 3.1 for the words on every nth frame', () => {
    const wf = detectGraph({ clip: 'a.mp4', words: 'car', every: 4, size: { w: 608, h: 1056 }, frames: 124, prefix: 'round/det' }) as ComfyUIPrompt
    const find = (cls: string) => Object.entries(wf).find(([, n]) => n.class_type === cls)!
    const [, det] = find('SAM3_Detect')
    const [textId, text] = find('CLIPTextEncode')
    const [ckptId] = find('CheckpointLoaderSimple')
    expect(det.inputs.conditioning).toEqual([textId, 0])
    expect(text.inputs).toMatchObject({ text: 'car', clip: [ckptId, 1] })
    expect(det.inputs).toMatchObject({ model: [ckptId, 0], threshold: 0.4, refine_iterations: 2, individual_masks: false })
    expect(find('VHS_LoadVideo')[1].inputs).toMatchObject({ video: 'a.mp4', select_every_nth: 4, frame_load_cap: 124, custom_width: 608 })
    expect(find('SaveImage')[1].inputs.filename_prefix).toBe('round/det')
  })
})

describe('media measures', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'round-measure-'))
  const make = (name: string, args: string[]) => {
    const f = path.join(dir, name)
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, f])
    return f
  }
  const sine = make('sine.wav', ['-f', 'lavfi', '-i', 'sine=f=440:d=1'])
  const sine2 = make('sine2.wav', ['-f', 'lavfi', '-i', 'sine=f=440:d=1'])
  const noise = make('noise.wav', ['-f', 'lavfi', '-i', 'anoisesrc=d=1:seed=7'])
  const a = make('a.mp4', ['-f', 'lavfi', '-i', 'testsrc=d=1:s=64x64:r=24', '-pix_fmt', 'yuv420p'])
  const a2 = make('a2.mkv', ['-i', a, '-c', 'copy'])
  const b = make('b.mp4', ['-f', 'lavfi', '-i', 'testsrc2=d=1:s=64x64:r=24', '-pix_fmt', 'yuv420p'])

  it('audioCorrelation', () => {
    expect(audioCorrelation(sine, sine2)).toBeGreaterThan(0.99)
    expect(Math.abs(audioCorrelation(sine, noise))).toBeLessThan(0.2)
  })

  it('framesIdentical', () => {
    expect(framesIdentical(a, a2)).toBe(true)
    expect(framesIdentical(a, b)).toBe(false)
  })
})
