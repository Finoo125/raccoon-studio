import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { batchParams, estimateFor, lengthsOf, readRenderSettings, saveRenderSettings, settingsOf, settingsWords, type FilmRenderSettings } from './batch'
import { renderUnits } from '@/lib/generation/video-cost'
import { h3RefModActive } from '@/lib/workflows/minimax-h3'
import type { VideoGenerationParams } from '@/types/video-workflow'

let dataDir: string
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-batch-')); process.env.RACCOON_DATA_DIR = dataDir })
afterEach(() => { delete process.env.RACCOON_DATA_DIR; fs.rmSync(dataDir, { recursive: true, force: true }) })

const FORM = {
  videoModel: 'minimax-h3', mode: 'ref2v', prompt: 'A woman waits', seed: 42, durationSeconds: 8, orientation: 'portrait',
  refImages: ['film/a.png'], refImageRoles: ['character'], continueFrom: 'video/x.mp4', inputImage: 'film/s.png',
  h3Checkpoint: 'eros', turbo: 'fast', realismLora: true, rife: true, filmGrain: true, upscale: false, vramMode: 'high',
  lora1: 'skin.safetensors', lora1Strength: 0.6, swapFaces: true, seedHunt: true, timeline: { segments: [] }, faceIdImage: 'film/f.png',
}

describe('the form settings a film batch renders with (render card)', () => {
  it('keeps how it renders, never what: no prompt, pictures, clips, length, seed, swap or hunt', () => {
    expect(settingsOf(FORM)).toEqual({
      h3Checkpoint: 'eros', turbo: 'fast', realismLora: true, rife: true, filmGrain: true, upscale: false, vramMode: 'high',
      lora1: 'skin.safetensors', lora1Strength: 0.6,
    })
  })
  it('saved and read back; nothing saved reads as null; a render with no measured speed keeps the one before', () => {
    expect(readRenderSettings()).toBeNull()
    saveRenderSettings(FORM, null)
    expect(readRenderSettings()?.rate).toBeNull()
    saveRenderSettings(FORM, 0.0123, 1000)
    expect(readRenderSettings()).toEqual({ params: settingsOf(FORM), rate: 0.0123, at: 1000 })
    saveRenderSettings(FORM, null, 2000)
    expect(readRenderSettings()).toEqual({ params: settingsOf(FORM), rate: 0.0123, at: 2000 })
  })
  it('leaves a value outside its set behind, so H3’s default renders (review minor 10)', () => {
    expect(settingsOf({ h3Checkpoint: 'toString', turbo: 'turbo', vramMode: 'huge', fps: 500, refModTokens: -3, budgetMp: 2, rife: true })).toEqual({ rife: true })
    expect(settingsOf({ h3Checkpoint: 'prism', turbo: true, vramMode: 'low', fps: 24, refModTokens: 257 }))
      .toEqual({ h3Checkpoint: 'prism', turbo: true, vramMode: 'low', fps: 24, refModTokens: 257 })
    expect(settingsWords({ h3Checkpoint: 'toString' } as never)).toEqual(['H3'])
  })
  it('one render: the settings, then the prefill as the form takes it, its own seed; face swap and hunts off', () => {
    const s: FilmRenderSettings = { params: settingsOf({ ...FORM, swapFaces: true }), rate: null, at: 0 }
    const p = batchParams(s, { prompt: 'She turns', durationSeconds: 6, orientation: 'landscape', references: [{ file: 'film/r.png', role: 'character' }] }, 7)
    expect(p).toMatchObject({
      videoModel: 'minimax-h3', mode: 'ref2v', prompt: 'She turns', durationSeconds: 6, orientation: 'landscape', seed: 7,
      refImages: ['film/r.png'], refImageRoles: ['character'], h3Checkpoint: 'eros', rife: true, realismLora: true, swapFaces: false, seedHunt: false,
    })
    // A start picture alone: the form's picture → video.
    const i2v = batchParams(s, { prompt: 'x', durationSeconds: 5, orientation: 'landscape', references: [], start: { file: 'film/s.png', width: 1280, height: 720 } }, 1)
    expect(i2v).toMatchObject({ mode: 'i2v', inputImage: 'film/s.png', inputImageWidth: 1280 })
  })
  it('RefMod off when Film Studio asks (AI mode: reference mode), else the saved value', () => {
    const s: FilmRenderSettings = { params: settingsOf({ ...FORM, refMod: 'anna.safetensors' }), rate: null, at: 0 }
    const p = { prompt: 'x', durationSeconds: 6, orientation: 'landscape' as const, references: [] }
    expect(batchParams(s, p, 1).refMod).toBe('anna.safetensors')
    expect(h3RefModActive(batchParams(s, p, 1))).toBe(true)
    const off = batchParams(s, p, 1, { refMod: false })
    expect(h3RefModActive(off)).toBe(false)
    expect('refMod' in off).toBe(false)
  })
  it('estimates with this PC’s measured speed, or not at all', () => {
    const s: FilmRenderSettings = { params: settingsOf(FORM), rate: 0.5, at: 0 }
    const units = (d: number) => renderUnits('minimax-h3', { ...s.params, mode: 'ref2v', durationSeconds: d } as VideoGenerationParams)
    expect(estimateFor(s, [6, 8])).toBe(Math.round((units(6) + units(8)) * 0.5))
    expect(estimateFor({ ...s, rate: null }, [6])).toBeNull()
  })
  it('reads the lengths an estimate adds up', () => {
    expect(lengthsOf(null)).toEqual([])
    expect(lengthsOf('6,8.5')).toEqual([6, 8.5])
    expect(lengthsOf('6,99')).toBeNull()
    expect(lengthsOf('6,x')).toBeNull()
    expect(lengthsOf(Array(61).fill('6').join(','))).toBeNull()
  })
  it('says the settings in a few words', () => {
    // Eros has its own steps: the Speed row does nothing there, so the card does not name it.
    expect(settingsWords(settingsOf(FORM))).toEqual(['Eros', 'realism LoRA', '1 LoRA', 'RIFE', 'grain'])
    expect(settingsWords({})).toEqual(['H3'])
    expect(settingsWords({ turbo: 'fast' })).toEqual(['H3', 'Fast'])
    expect(settingsWords({ turbo: true })).toEqual(['H3', 'Draft'])
  })
})
