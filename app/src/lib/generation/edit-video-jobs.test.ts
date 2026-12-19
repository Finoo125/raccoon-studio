import { describe, it, expect } from 'vitest'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { videoEditTaskById } from '@/lib/workflows/video-edit-tasks'
import { editVideoJobs } from './edit-video-jobs'

const p = { mode: 'edit', prompt: 'rain', seed: -1, editSource: 'c.mp4 [output]', versions: 3, editVideoTask: 'weather' } as VideoGenerationParams

describe('editVideoJobs', () => {
  it('queues N versions on consecutive seeds, each stamped', () => {
    const jobs = editVideoJobs(p, videoEditTaskById('weather'), 100, 'g1')
    expect(jobs.map((j) => j.seed)).toEqual([100, 101, 102])
    for (const j of jobs) expect(j).toMatchObject({ editGroup: 'g1', editFrom: 'c.mp4 [output]', editVideoTask: 'weather', seedHunt: false })
  })

  it('a tool is one job, whatever Versions says; versions are capped at 4', () => {
    expect(editVideoJobs(p, videoEditTaskById('upscale'), 100, 'g')).toHaveLength(1)
    expect(editVideoJobs({ ...p, versions: 9 }, videoEditTaskById('weather'), 1, 'g')).toHaveLength(4)
    expect(editVideoJobs({ ...p, versions: undefined }, videoEditTaskById('weather'), 1, 'g')).toHaveLength(1)
  })

  // Stamping 'restyle' onto a job from before tasks would send its whole instruction through the task's wording:
  // "Transform this video into Transform this video into…" instead of the graph it rendered with.
  it('a job from before tasks is not given a task', () => {
    const old = { ...p, editVideoTask: undefined, editKind: 'style' } as VideoGenerationParams
    const [job] = editVideoJobs(old, videoEditTaskById('restyle'), 5, 'g')
    expect(job.editVideoTask).toBeUndefined()
    expect(job).toMatchObject({ editGroup: 'g', editFrom: 'c.mp4 [output]', editKind: 'style' })
  })

  it("carries only its own words: the other tasks' stay in the form", () => {
    const [job] = editVideoJobs({ ...p, editWords: { outfit: 'a jacket' } }, videoEditTaskById('weather'), 5, 'g')
    expect(job.prompt).toBe('rain')
    expect('editWords' in job).toBe(false)
  })

  it('a swap job carries the faces and settings it ran with', () => {
    const s = { ...p, editVideoTask: 'swap-face', editSwapFaces: { clip: p.editSource!, faces: [{ reference: 'r.png', faceModel: 'a' }] }, editSwapKeep: { covered: true, turned: false }, editSwapTune: { fadeSeconds: 0.5 } } as VideoGenerationParams
    const [job] = editVideoJobs(s, videoEditTaskById('swap-face'), 1, 'g')
    expect(job).toMatchObject({ editGroup: 'g', editFrom: p.editSource, editSwapFaces: s.editSwapFaces, editSwapKeep: s.editSwapKeep, editSwapTune: s.editSwapTune })
  })
})

describe("Simple's edit", () => {
  // The overlay unsets everything Simple hides (duration, fps and orientation too): an edit must not need them.
  it('renders the graph Advanced renders when nothing hidden is set', async () => {
    const { minimaxH3Workflow } = await import('@/lib/workflows/minimax-h3')
    const { simpleEditVideoValues } = await import('@/lib/workflows/simple-values')
    const form = {
      mode: 'edit', videoModel: 'minimax-h3', prompt: 'night, heavy rain', seed: 7, durationSeconds: 5, fps: 24, orientation: 'portrait',
      h3Checkpoint: 'prism', vramMode: 'medium', editSource: 'c.mp4 [output]', editSourceWidth: 608, editSourceHeight: 1056,
      editSourceFrames: 124, editSourceHasAudio: true, editVideoTask: 'weather',
      lora1: '', lora2: '', lora3: '', lora4: '',
    } as VideoGenerationParams
    const simple = { ...form, ...simpleEditVideoValues(form, {}), seed: 7 }
    expect(minimaxH3Workflow.buildPrompt(simple)).toEqual(minimaxH3Workflow.buildPrompt({ ...form, editSwapFace: false, realismLora: false }))
  })
})

describe('editClipAction (Recent → Edit this clip)', () => {
  const h = { steps: [{ id: 's0', file: 'c.mp4 [output]', label: 'Original' }, { id: 's1', file: 'k.mp4 [output]', label: 'x', parentId: 's0' }], currentId: 's1' }

  it('an unkept version of this History becomes the next step, hung on the step it was made from', async () => {
    const { editClipAction } = await import('./edit-video-jobs')
    expect(editClipAction(h, 'v2.mp4 [output]', 'c.mp4 [output]')).toEqual({ kind: 'continue', from: 'c.mp4 [output]' })
  })

  it('any other clip is simply the clip to edit: a new History, or the step that already holds it', async () => {
    const { editClipAction } = await import('./edit-video-jobs')
    expect(editClipAction(h, 'other.mp4 [output]', undefined)).toEqual({ kind: 'set' })
    expect(editClipAction(h, 'other.mp4 [output]', 'not-in-this-history.mp4 [output]')).toEqual({ kind: 'set' })
    expect(editClipAction(h, 'k.mp4 [output]', 'c.mp4 [output]')).toEqual({ kind: 'set' })
  })
})
