import { describe, it, expect } from 'vitest'
import {
  VIDEO_EDIT_TASKS, looseRefuses, videoEditTaskById, videoEditTaskOf, videoEditTaskPrompt, videoTaskInputProblem, videoStepLabel,
} from './video-edit-tasks'
import type { VideoGenerationParams } from '@/types/video-workflow'

const T = videoEditTaskById

describe('video edit tasks', () => {
  it('a task writes its instruction, then the lead and the words, then the picture sentences', () => {
    expect(videoEditTaskPrompt(T('change'), 'vfx_edit:', 'make the cape red', [])).toBe('vfx_edit: make the cape red')
    expect(videoEditTaskPrompt(T('outfit'), 'vfx_edit:', 'a red leather jacket', []))
      .toBe("vfx_edit: Change the person's outfit; keep their face, hair, body, pose, motion and the place. The new outfit: a red leather jacket")
    expect(videoEditTaskPrompt(T('outfit'), 'vfx_edit:', '', ['The new outfit is the one shown in <Picture 1>.']))
      .toBe("vfx_edit: Change the person's outfit; keep their face, hair, body, pose, motion and the place. The new outfit is the one shown in <Picture 1>.")
    expect(videoEditTaskPrompt(T('restyle'), 'style_transfer:', 'a hand-drawn anime style', []))
      .toBe('style_transfer: Transform this video into a hand-drawn anime style')
  })
  it('a job from before tasks reads as the task its kind names; Loosely is Change something', () => {
    expect(videoEditTaskOf({})).toBe('change')
    // Loosely re-performs the clip (Change something only); New sound never reads Follow, so it stays itself (Plan 1 review).
    expect(videoEditTaskOf({ editFollow: 'loose', editVideoTask: 'swap-person' })).toBe('change')
    expect(videoEditTaskOf({ editFollow: 'loose', editVideoTask: 'new-sound' })).toBe('new-sound')
    expect(looseRefuses(videoEditTaskById('new-sound'))).toBe(false)
    expect(looseRefuses(videoEditTaskById('change'))).toBe(false)
    expect(looseRefuses(videoEditTaskById('swap-person'))).toBe(true)
    expect(looseRefuses(videoEditTaskById('cut'))).toBe(false)
    expect(videoEditTaskOf({ editKind: 'style' })).toBe('restyle')
    expect(videoEditTaskOf({ editKind: 'head' })).toBe('swap-head')
    expect(videoEditTaskOf({ editVideoTask: 'weather', editFollow: 'loose' })).toBe('change')
  })
  // Spec 2026-11-30 part 3: a Change something + first frame job (or one from before tasks) opens on the new task.
  it('a job with an edited first frame reads as Follow an edited frame, under Exactly only', () => {
    expect(videoEditTaskOf({ editFirstFrame: 'f.png' })).toBe('follow-frame')
    expect(videoEditTaskOf({ editVideoTask: 'change', editFirstFrame: 'f.png' })).toBe('follow-frame')
    expect(videoEditTaskOf({ editVideoTask: 'change', editFirstFrame: 'f.png', editFollow: 'loose' })).toBe('change')
    expect(videoEditTaskOf({ editVideoTask: 'outfit', editFirstFrame: 'f.png' })).toBe('outfit')
    expect(videoEditTaskOf({ editKind: 'style', editFirstFrame: 'f.png' })).toBe('restyle')
  })
  it('says what an input is missing', () => {
    const p = { mode: 'edit', prompt: '' } as VideoGenerationParams
    expect(videoTaskInputProblem(T('weather'), p)).toBe('Say what to change first.')
    expect(videoTaskInputProblem(T('outfit'), p)).toBe('Describe the outfit, or add a picture of it.')
    expect(videoTaskInputProblem(T('outfit'), { ...p, editPictures: ['o.png'] })).toBeNull()
    expect(videoTaskInputProblem(T('swap-head'), { ...p, prompt: 'a face' })).toBe('Swap head needs a face picture.')
    expect(videoTaskInputProblem(T('swap-head'), { ...p, editPictures: ['f.png'] })).toBe('Describe the new face first.')
    // Advanced: a described face picture stands in for the words, as today (editHasInstruction)
    expect(videoTaskInputProblem(T('swap-head'), { ...p, editPictures: ['f.png'], editPictureNotes: ['woman, fifties'] })).toBeNull()
    expect(videoTaskInputProblem(T('upscale'), p)).toBeNull()
    expect(videoTaskInputProblem(T('swap-person'), { ...p, prompt: 'a woman' })).toBe('Swap person needs a picture of the person.')
    expect(videoTaskInputProblem(T('swap-person'), { ...p, editPictures: ['l.png'] })).toBe('Describe the person first.')
    expect(videoTaskInputProblem(T('new-sound'), p)).toBe('Describe the new sound or the music first.')
    expect(videoTaskInputProblem(T('new-sound'), { ...p, editMusic: 'upbeat city pop' })).toBeNull()
    expect(videoTaskInputProblem(T('new-sound'), { ...p, prompt: 'heavy rain' })).toBeNull()
    expect(videoTaskInputProblem(T('follow-frame'), { ...p, prompt: 'a red jacket' })).toBe('Edit the first frame first, or add it.')
    expect(videoTaskInputProblem(T('follow-frame'), { ...p, editFirstFrame: 'f.png' })).toBe('Say what changed first.')
    expect(videoTaskInputProblem(T('follow-frame'), { ...p, editFirstFrame: 'f.png', prompt: 'a red jacket' })).toBeNull()
  })
  it('every task has exactly one of a LoRA kind, a tool or the sound; ids are unique', () => {
    for (const t of VIDEO_EDIT_TASKS) expect([!!t.kind, !!t.tool, !!t.sound].filter(Boolean), t.id).toHaveLength(1)
    expect(new Set(VIDEO_EDIT_TASKS.map((t) => t.id)).size).toBe(16)
  })
  // Spec 2026-12-02-edit-video-face-swap-box-design.md: the owner picks the face swap as its own box under the model.
  it('keeps Swap face out of the task grid: it has its own box under the model', () => {
    expect(videoEditTaskById('swap-face').group).toBe('face-swap')
    expect(VIDEO_EDIT_TASKS.filter((t) => t.group === 'person').map((t) => t.id))
      .toEqual(['change', 'outfit', 'swap-head', 'swap-person', 'follow-frame'])
  })
  // Part 3 (spec 2026-11-30-edit-video-new-tasks-design.md): Character Swap v1.1 swapped 6/6 in the round of 2026-11-29.
  it('swap-person is a Person task on the person kind with a required person picture', () => {
    expect(T('swap-person')).toMatchObject({ group: 'person', kind: 'person', where: 'whole', words: 'required', picture: { role: 'character', need: 'required' } })
  })
  it('follow-frame is a whole-clip Person task on the vfx kind that takes the edited first frame', () => {
    expect(T('follow-frame')).toMatchObject({ group: 'person', kind: 'vfx', firstFrame: true, where: 'whole', words: 'required' })
    expect(T('follow-frame').picture).toBeUndefined()
  })
  it("new-sound is the Sound row's whole-clip task with no edit file", () => {
    expect(T('new-sound')).toMatchObject({ group: 'sound', sound: true, where: 'whole' })
    expect(T('new-sound').kind).toBeUndefined()
  })
  // The owner's verdicts, 2026-11-29, on the round of 2026-11-28 (90 clips, PRISM and 10Eros Max, 3 seeds each; contact
  // sheet in comfyui/ComfyUI/output/edit-video-tasks/2026-11-28): every task ships on every version. Hybrid, SparseRef15
  // and Standard were not rendered and take PRISM's verdict. A change here is a decision.
  it('offers what the owner judged: every task on every version', () => {
    const offered = Object.fromEntries(VIDEO_EDIT_TASKS.map((t) => [t.id, Object.entries(t.offers).filter(([, v]) => v !== true).map(([k]) => k)]))
    expect(offered).toEqual({
      change: [], outfit: [], 'swap-head': [], 'swap-face': [], 'new-background': [], weather: [], relight: [], 'colour-look': [],
      restyle: [], remove: [], cut: [], upscale: [], smoother: [],
      // The owner's verdicts 2026-11-30 on the round of 2026-11-29 (PRISM only, 3 seeds): both ship.
      'swap-person': [], 'new-sound': [],
      // The owner's verdicts 2026-11-30 on the round's follow-up (PRISM, seeds 31-33): edit one frame ships.
      'follow-frame': [],
    })
  })
  // Remove took the cup off the table 6 of 6 and left the car in the street 6 of 6, on both versions (owner: keep it,
  // for small things). The button says so before a render does.
  it('Remove something says it is for small things', () => {
    expect(videoEditTaskById('remove').hint).toBe('Takes a small thing out of the clip (a cup, a sign, a logo) and fills in what was behind it.')
  })

  // Owner's verdict 2026-11-29 (48 clips, PRISM and 10Eros Max, 3 seeds, sheet in output/edit-video-mark/2026-11-29): all
  // three keep Marked area. Outside the mark stayed at the load/save floor (1.9-2.6) against 6-47 for the whole clip.
  // Remove with a mark took the cup out 3 of 3 on PRISM and 1 of 3 on 10Eros Max: kept on every version, the guide says so.
  it('Marked area is offered for Change something, Outfit and Remove something only', () => {
    const either = VIDEO_EDIT_TASKS.filter((t) => t.where === 'either').map((t) => t.id)
    expect(either).toEqual(['change', 'outfit', 'remove'])
    expect(VIDEO_EDIT_TASKS.every((t) => t.where === 'either' || t.where === 'whole')).toBe(true)
  })
  it('labels a step by its task', () => {
    expect(videoStepLabel({ prompt: 'make the cape red' })).toBe('make the cape red')
    expect(videoStepLabel({ prompt: 'night, heavy rain', editVideoTask: 'weather' })).toBe('Weather: night, heavy rain')
    expect(videoStepLabel({ prompt: '', editVideoTask: 'upscale' })).toBe('Upscale 1.5×')
  })
})

import { videoTaskClipProblem, type VideoEditTaskId } from './video-edit-tasks'

describe('which clip a task fits', () => {
  const fit = (id: VideoEditTaskId, c: Partial<{ frames: number; fps: number; width: number; height: number }>) =>
    videoTaskClipProblem(videoEditTaskById(id), { frames: 124, fps: 24, width: 608, height: 1056, ...c })
  it('a long clip offers only Cut', () => {
    expect(fit('weather', { frames: 1008 })).toBe('Cut a part of up to 15 seconds first')
    expect(fit('cut', { frames: 1008 })).toBeNull()
  })
  it('Smoother motion needs 24 fps and is done once', () => {
    expect(fit('smoother', { fps: 30 })).toBe('Needs a 24 fps clip. Cut makes one.')
    expect(fit('smoother', { fps: 36 })).toBe('Already smooth')
    expect(fit('smoother', {})).toBeNull()
  })
  it('Upscale only up to the size an edit renders', () => {
    expect(fit('upscale', { width: 1080, height: 1920 })).toBe('This clip is already larger than an edit renders')
    expect(fit('upscale', { width: 768, height: 1344 })).toBeNull()
  })
})

describe('videoTaskClipProblem long clips', () => {
  it('lets Swap face take a clip of any length and keeps every other task at 15 s', () => {
    const long = { frames: 24 * 300, fps: 30, width: 1920, height: 1080 }
    expect(videoTaskClipProblem(videoEditTaskById('swap-face'), long)).toBeNull()
    expect(videoTaskClipProblem(videoEditTaskById('change'), long)).toBe('Cut a part of up to 15 seconds first')
    expect(videoTaskClipProblem(videoEditTaskById('upscale'), long)).toBe('Cut a part of up to 15 seconds first')
  })
})
