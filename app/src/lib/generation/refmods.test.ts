import { describe, it, expect } from 'vitest'
import { keepRefMod, withRefMod } from './refmods'
import type { VideoGenerationParams } from '@/types/video-workflow'

const LIST = [{ name: 'anna', tokens: 2048 }, { name: 'ben', tokens: 1024 }]
const p = (over: Partial<VideoGenerationParams> = {}): VideoGenerationParams =>
  ({ prompt: '', mode: 't2v', orientation: 'landscape', durationSeconds: 5, fps: 24, seed: 1, ...over })

describe('keepRefMod', () => {
  it('keeps a remembered RefMod while the list is unknown (ComfyUI offline)', () => {
    expect(keepRefMod('anna', null)).toBe('anna')
  })
  it('drops one the list proves is gone', () => {
    expect(keepRefMod('anna', [])).toBeUndefined()
    expect(keepRefMod('gone', LIST)).toBeUndefined()
    expect(keepRefMod('anna', LIST)).toBe('anna')
    expect(keepRefMod(undefined, LIST)).toBeUndefined()
  })
})

describe('withRefMod', () => {
  it('adds the picked RefMod\'s tokens to what renders', () => {
    expect(withRefMod(p({ refMod: 'anna' }), LIST, true)).toEqual(p({ refMod: 'anna', refModTokens: 2048 }))
  })
  it('sends no RefMod on a checkpoint that takes no references', () => {
    expect(withRefMod(p({ refMod: 'anna' }), LIST, false).refMod).toBeUndefined()
  })
  it('leaves a job without one alone', () => {
    const q = p()
    expect(withRefMod(q, LIST, true)).toBe(q)
  })
  it('sends none while the list is unknown (offline, or a node pack from before RefMods)', () => {
    expect(withRefMod(p({ refMod: 'anna' }), null, true).refMod).toBeUndefined()
  })
  it('sends none the list proves gone (a rerun of a deleted RefMod)', () => {
    expect(withRefMod(p({ refMod: 'gone' }), LIST, true).refMod).toBeUndefined()
  })
})
