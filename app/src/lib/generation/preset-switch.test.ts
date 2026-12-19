import { describe, it, expect } from 'vitest'
import { nativeSizeUpgrade, switchPresetParams } from './preset-switch'
import { workflows } from '@/lib/workflows'
import type { GenerationParams } from '@/types/workflow'
import { QWEN21_SHEET_PROMPT } from '@/lib/workflows/qwen21'

const wf = (id: string) => workflows.find((w) => w.id === id)!

describe('switchPresetParams', () => {
  // Review Focus 1 (part 3 plan): MOSS / Klein Edit offer no chips.
  it('turns off an edit chip the next edit preset does not offer', () => {
    const qwen = wf('qwen21-edit')
    const bare = { ...qwen, id: 'x-edit', editTasks: [] }
    const sheet = { ...qwen.defaultParams, prompt: QWEN21_SHEET_PROMPT, editChip: 'sheet' } as GenerationParams
    expect(switchPresetParams(sheet, qwen, bare, undefined)).toMatchObject({ editChip: undefined, prompt: '' })
    const typed = { ...sheet, prompt: 'make it blue' }
    expect(switchPresetParams(typed, qwen, bare, undefined)).toMatchObject({ editChip: undefined, prompt: 'make it blue' })
    expect(switchPresetParams(sheet, qwen, qwen, undefined).editChip).toBe('sheet')
  })
  // Review Focus 2: an edit model that does not offer the task falls back to Change something, words kept.
  it('falls back to Change something on an edit model without the task', () => {
    const qwen = wf('qwen21-edit'), moss = wf('moss-edit'), klein = wf('klein-edit')
    const angle = { ...qwen.defaultParams, editTask: 'angle', prompt: 'low angle' } as GenerationParams
    expect(switchPresetParams(angle, qwen, moss, undefined)).toMatchObject({ editTask: 'change', prompt: 'low angle' })
    expect(switchPresetParams(angle, qwen, klein, undefined).editTask).toBe('angle')
  })
  // Final review #2: the chip follows the task across a switch, both ways.
  it('gives the chip back on Qwen and takes it away elsewhere', () => {
    const qwen = wf('qwen21-edit'), klein = wf('klein-edit')
    const sheet = { ...klein.defaultParams, editTask: 'sheet', prompt: '' } as GenerationParams
    expect(switchPresetParams(sheet, klein, qwen, undefined).editChip).toBe('sheet')
    const head = { ...qwen.defaultParams, editTask: 'bfs', editChip: 'bfs', prompt: '' } as GenerationParams
    expect(switchPresetParams(head, qwen, klein, undefined)).toMatchObject({ editTask: 'change', editChip: undefined })
  })

  // Final review 2026-10-02: a gallery "Edit with Qwen" link used to skip the
  // session restore, so the form ran on Anima's defaults and the persist effect
  // overwrote the saved session — LoRAs, tiled VAE decode, job count all gone.
  // The link now restores the session and switches to the Edit preset with this.
  it('keeps the session settings a switch does not own, and takes the target preset defaults', () => {
    const anima = wf('anima')
    const saved = {
      ...anima.defaultParams, prompt: `${anima.defaultParams.prompt}a fox`,
      tiledVaeDecode: true, jobCount: 3, detailer: false, cfg: 4.5,
      loras: [{ name: 'anima-style.safetensors', strength: 0.8 }],
    } as GenerationParams
    const p = switchPresetParams(saved, anima, wf('qwen21'), undefined)
    expect(p).toMatchObject({ tiledVaeDecode: true, jobCount: 3, detailer: false, cfg: 1, steps: 40, sampler: 'euler' })
    // Anima's quality prefix goes, the description stays.
    expect(p.prompt).toBe('a fox')
    // An Anima LoRA cannot load on Qwen: the Edit preset's own (none yet) comes back.
    expect(p.loras?.every((l) => !l.name)).toBe(true)
  })

  it('turns the detailer off on H3 Image and hands the next preset its own default back', () => {
    const krea = wf('krea2-turbo')
    const onH3 = switchPresetParams({ ...krea.defaultParams, prompt: 'a fox' } as GenerationParams, krea, wf('h3-image'), undefined)
    expect(onH3.detailer).toBe(false)
    expect(switchPresetParams(onH3, wf('h3-image'), krea, undefined).detailer).toBeUndefined()
    // A user's own choice on a preset that has no default of its own still travels.
    expect(switchPresetParams({ ...onH3, detailer: false }, krea, wf('z-image-turbo'), undefined).detailer).toBe(false)
  })

  it('keeps the LoRA stack between presets of one family', () => {
    const turbo = wf('qwen21-turbo')
    const saved = { ...turbo.defaultParams, prompt: 'x', loras: [{ name: 'qwen-style.safetensors', strength: 0.6 }] } as GenerationParams
    expect(switchPresetParams(saved, turbo, wf('qwen21-edit'), undefined).loras)
      .toEqual([{ name: 'qwen-style.safetensors', strength: 0.6 }])
  })

  it('brings back the target preset\'s stashed stack across families', () => {
    const stash = [{ name: 'mine.safetensors', strength: 1 }]
    const saved = { ...wf('anima').defaultParams, prompt: 'x' } as GenerationParams
    expect(switchPresetParams(saved, wf('anima'), wf('qwen21-edit'), stash).loras).toBe(stash)
  })
})

describe('nativeSizeUpgrade', () => {
  const wf = (id: string) => workflows.find((w) => w.id === id)!
  it('moves a saved 1 MP session on a native-2 MP preset to its 2 MP size and the preset defaults', () => {
    expect(nativeSizeUpgrade({ width: 832, height: 1216 }, wf('qwen21-turbo'))).toEqual({ width: 1248, height: 1824, upscale: false })
    expect(nativeSizeUpgrade({ width: 1344, height: 768 }, wf('krea2-turbo'))).toEqual({ width: 2016, height: 1152, upscale: false })
  })
  it('leaves 2 MP sizes and 1 MP presets alone', () => {
    expect(nativeSizeUpgrade({ width: 1248, height: 1824 }, wf('qwen21-turbo'))).toEqual({})
    expect(nativeSizeUpgrade({ width: 832, height: 1216 }, wf('z-image-turbo'))).toEqual({})
  })
})
