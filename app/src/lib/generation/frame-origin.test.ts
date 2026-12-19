import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditHistory } from './edit-history'
import type { GenerationParams } from '@/types/workflow'
import { editTaskPrompt } from '@/lib/workflows/edit-tasks'
import { claimsPrefill } from '@/lib/workflows/video-page'

const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) } }
}
beforeEach(() => {
  vi.stubGlobal('localStorage', memory())
  vi.resetModules()
})
afterEach(() => vi.unstubAllGlobals())

const CLIP = 'video/MinimaxH3/2026-11-30/walk.mp4 [output]'
// Original (the stamped frame) ← a Change ← a Relight ← an Upscale (current): Edit Image's History, each step's job.
const JOBS: Record<string, Partial<GenerationParams>> = {
  j1: { editTask: 'change', prompt: 'make her hoodie a red leather jacket' },
  j2: { editTask: 'relight', prompt: 'warm light' },
  j3: { editTask: 'upscale', prompt: '' },
}
const H: EditHistory = {
  steps: [
    { id: 'o', file: 'frame.png', label: 'Original' },
    { id: 'c', file: 'c.png', label: 'Change', parentId: 'o', jobId: 'j1' },
    { id: 'r', file: 'r.png', label: 'Relight', parentId: 'c', jobId: 'j2' },
    { id: 'u', file: 'u.png', label: 'Upscale', parentId: 'r', jobId: 'j3' },
  ],
  currentId: 'u',
}
const paramsOf = (id: string) => JOBS[id] as GenerationParams | undefined

describe('the frame stamp (spec 2026-11-30 part 3, the round trip)', () => {
  it('stampFrame survives a reload, and keeps the newest 50', async () => {
    const a = await import('./frame-origin')
    for (let i = 0; i < 55; i++) a.stampFrame(`f${i}.png`, { clip: CLIP })
    vi.resetModules()
    const b = await import('./frame-origin')
    expect(b.originOf('f54.png')).toEqual({ clip: CLIP })
    expect(b.originOf('f5.png')).toEqual({ clip: CLIP })
    expect(b.originOf('f4.png')).toBeUndefined()
  })
  it('stampedStep finds the stamp from a later step; none stamped is none', async () => {
    const { stampedStep, stampFrame, originOf } = await import('./frame-origin')
    expect(stampedStep(H, originOf)).toBeUndefined()
    stampFrame('frame.png', { clip: CLIP })
    expect(stampedStep(H, originOf)?.id).toBe('o')
  })
  it('frameOrigins reads the store once for a whole walk (Plan 2 re-review: once per step, on every render)', async () => {
    const { frameOrigins, stampedStep, stampFrame } = await import('./frame-origin')
    stampFrame('frame.png', { clip: CLIP })
    const get = vi.spyOn(localStorage, 'getItem')
    const origins = frameOrigins()
    expect(stampedStep(H, origins)?.id).toBe('o')
    expect(origins('frame.png')).toEqual({ clip: CLIP })
    expect(get).toHaveBeenCalledTimes(1)
  })
})

describe('what goes back to Edit Video', () => {
  it('roundTripWords joins each step\'s rendered instruction in order; a tool or a gone job adds nothing', async () => {
    const { roundTripWords } = await import('./frame-origin')
    const from = H.steps[0]
    expect(roundTripWords(H, from, paramsOf))
      .toBe(`${editTaskPrompt(JOBS.j1 as GenerationParams)} ${editTaskPrompt(JOBS.j2 as GenerationParams)}`)
    expect(roundTripWords(H, from, (id) => (id === 'j1' ? undefined : paramsOf(id)))).toBe(editTaskPrompt(JOBS.j2 as GenerationParams))
    expect(roundTripWords({ ...H, currentId: 'o' }, from, paramsOf)).toBe('')
  })
  it('roundTripProblem names a shape change since the stamp', async () => {
    const { roundTripProblem } = await import('./frame-origin')
    const from = H.steps[0]
    expect(roundTripProblem(H, from, paramsOf)).toBeNull()
    const padded = { ...H, steps: H.steps.map((s) => (s.id === 'r' ? { ...s, pad: { left: 10, right: 10, top: 0, bottom: 0 } } : s)) } as EditHistory
    expect(roundTripProblem(padded, from, paramsOf)).toBe("Expand and New shape change the frame's shape; the clip cannot follow them.")
    const byJob = (id: string) => (id === 'j2' ? ({ ...JOBS.j2, editPad: { left: 0, right: 0, top: 20, bottom: 20 } } as GenerationParams) : paramsOf(id))
    expect(roundTripProblem(H, from, byJob)).toBe("Expand and New shape change the frame's shape; the clip cannot follow them.")
  })
  it('followFramePrefill returns to the origin clip, its facts read again', async () => {
    const { followFramePrefill } = await import('./frame-origin')
    const pre = followFramePrefill(CLIP, 'u.png', 'a red leather jacket')
    expect(pre.workflowId).toBe('minimax-h3')
    expect(pre.params).toMatchObject({
      mode: 'edit', videoModel: 'minimax-h3', editVideoTask: 'follow-frame', editKind: 'vfx',
      editSource: CLIP, editFirstFrame: 'u.png', prompt: 'a red leather jacket',
    })
    for (const k of ['editSourceWidth', 'editSourceHeight', 'editSourceFrames', 'editSourceHasAudio', 'editSourceFps'] as const) {
      expect(k in pre.params && pre.params[k] === undefined, k).toBe(true)
    }
    expect(claimsPrefill('edit', pre.params)).toBe(true)
  })
  // Final review (minor #7, graded up: typed words lost): back from Edit Image with no instruction since the stamp
  // (the stamped frame itself, or only tool steps), the words typed on Edit Video stay.
  it('followFramePrefill with no words carried back leaves the typed words alone', async () => {
    const { followFramePrefill } = await import('./frame-origin')
    expect('prompt' in followFramePrefill(CLIP, 'frame.png', '').params).toBe(false)
  })
})
