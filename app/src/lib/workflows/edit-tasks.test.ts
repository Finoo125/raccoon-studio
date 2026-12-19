import { describe, expect, it, vi } from 'vitest'
import {
  CAMERA_AVOID, CAMERA_DEFAULT, EDIT_MODELS, EDIT_TASKS, EXPAND_FILL, KEEP_THE_REST, RELIGHT_DEFAULT, TASK_INSTRUCTIONS, arriving, cameraWords, editPad, editTaskById, snapTurn, turnLabel,
  editTaskPrompt, jobFields, pickTask, relightWords, taskFallback, taskFields, taskOf, taskProblem, linkTask } from './edit-tasks'
import { QWEN21_BFS_PROMPT, QWEN21_SHEET_PROMPT } from './qwen21'
import { getWorkflow, workflows } from './index'
import type { GenerationParams } from '@/types/workflow'

describe('edit tasks', () => {
  // The Film API's wordings, measured in plan 1B Task 6 — they move here unchanged.
  it('keeps the Film API wordings word for word', () => {
    expect(TASK_INSTRUCTIONS).toEqual({
      angle: 'Rotate the camera around the scene to a clearly different viewpoint, as described; keep the same people, faces, hair, clothes and place.',
      framing: 'Change the framing: closer or wider as described, keep everything else.',
      weather: 'Keep the scene and people; change the time of day, weather or season as described, and light the whole scene to match.',
      relight: 'Keep the scene and people; change only the lighting as described.',
      sheet: QWEN21_SHEET_PROMPT,
      'face-closeup': "A close-up portrait of this person's face, soft even diffused light, matte natural skin, looking at the camera.",
    })
    expect(KEEP_THE_REST).toBe('Keep everything else exactly the same.')
  })

  it('leaves a prompt with no task alone (Film API, older jobs)', () => {
    expect(editTaskPrompt({ prompt: 'make it red' })).toBe('make it red')
  })
  it('puts Keep the rest after the words of Change something', () => {
    expect(editTaskPrompt({ editTask: 'change', prompt: 'make it red.' })).toBe('make it red. Keep everything else exactly the same.')
  })
  it('puts the words after a task instruction', () => {
    expect(editTaskPrompt({ editTask: 'relight', prompt: 'warm light from the left' })).toBe(`${TASK_INSTRUCTIONS.relight} warm light from the left`)
    expect(editTaskPrompt({ editTask: 'face-closeup', prompt: '  ' })).toBe(TASK_INSTRUCTIONS['face-closeup'])
  })
  it('does not double a chip text a saved form still holds', () => {
    expect(editTaskPrompt({ editTask: 'sheet', prompt: QWEN21_SHEET_PROMPT })).toBe(QWEN21_SHEET_PROMPT)
  })
  // Final review #3: a gallery sheet link, an old saved form or an old edited chip job holds the chip's text.
  it('does not repeat an instruction the words start with', () => {
    expect(editTaskPrompt({ editTask: 'sheet', prompt: `${QWEN21_SHEET_PROMPT}, barefoot` })).toBe(`${QWEN21_SHEET_PROMPT} barefoot`)
  })
  // Final review #6: Reuse brings the composed Change prompt back as words.
  it('does not repeat Keep the rest', () => {
    expect(editTaskPrompt({ editTask: 'change', prompt: `make it red. ${KEEP_THE_REST}` })).toBe(`make it red. ${KEEP_THE_REST}`)
  })
  it('sends the head swap prompt verbatim', () => expect(editTaskPrompt({ editTask: 'bfs', prompt: 'anything' })).toBe(QWEN21_BFS_PROMPT))
  it('sends no prompt for a tool', () => expect(editTaskPrompt({ editTask: 'upscale', prompt: 'x' })).toBe(''))

  it('never offers MOSS a pose, angle or framing change, and the head swap only on Qwen', () => {
    for (const id of ['face-closeup', 'sheet', 'angle', 'framing'] as const) expect(editTaskById(id).offers['moss-edit'], id).not.toBe(true)
    for (const m of EDIT_MODELS) expect(editTaskById('bfs').offers[m] === true, m).toBe(m === 'qwen21-edit')
  })
  it('says why wherever a task is not offered', () => {
    for (const t of EDIT_TASKS) for (const m of EDIT_MODELS) {
      const o = t.offers[m]
      expect(o === true || (typeof o === 'string' && o.length > 0), `${t.id} on ${m}`).toBe(true)
    }
  })
  it('falls back to Change something', () => expect(editTaskById(undefined).id).toBe('change'))

  // The owner's verdicts on the measured contact sheets (plan Task 5/6, 2026-11-25): a change here is a decision.
  it('offers what the owner judged', () => {
    const Q = 'qwen21-edit', M = 'moss-edit', K = 'klein-edit', H = 'h3-image-edit'
    const offered = Object.fromEntries(EDIT_TASKS.map((t) => [t.id, EDIT_MODELS.filter((m) => t.offers[m] === true)]))
    expect(offered).toEqual({
      change: [Q, M, K, H], outfit: [Q, K, H], 'face-closeup': [Q, K, H], sheet: [Q, K, H], bfs: [Q], 'smooth-skin': [Q, K, H],
      'new-background': [Q, K, H], relight: [Q, K, H], weather: [Q, K, H], angle: [Q, K], framing: [Q, K], 'colour-palette': [Q, K, H],
      'remove-object': [K], 'cut-out': [Q, M, K, H], 'remove-text': [Q, K, H], upscale: [Q, M, K, H],
      expand: [Q], 'new-shape': [Q],
    })
  })

  // Review Focus 1: a Character sheet saved before tasks existed renders the very same graph.
  it('renders an old Character sheet job byte for byte', () => {
    const w = getWorkflow('qwen21-edit')!
    // Qwen Edit runs the detailer by default, whose seed is drawn per build: pin Math.random so two builds compare.
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const p = { ...w.defaultParams, qwenReferences: ['a.png'], seed: 1, editChip: 'sheet', prompt: QWEN21_SHEET_PROMPT } as GenerationParams
    expect(w.buildPrompt({ ...p, editTask: 'sheet' })).toStrictEqual(w.buildPrompt(p))
    vi.restoreAllMocks()
  })
})

// The task table's model columns are the Edit page's presets (pageOf: a preset with referenceSlots is 'edit').
describe('EDIT_MODELS', () => {
  it('lists exactly the presets that take reference pictures', () =>
    expect(workflows.filter((w) => w.referenceSlots).map((w) => w.id).sort()).toEqual([...EDIT_MODELS].sort()))
  // A Generate preset never runs a task's tool graph or composed instruction, even if editTask rides along.
  it('only edit presets read editTask', () => {
    const w = getWorkflow('z-image-turbo')!
    const p = { ...w.defaultParams, prompt: 'a red fox', seed: 1, detailer: false, qwenReferences: ['a.png'] } as GenerationParams
    const plain = w.buildPrompt(p)
    expect(w.buildPrompt({ ...p, editTask: 'upscale' })).toStrictEqual(plain)
    expect(w.buildPrompt({ ...p, editTask: 'relight' })).toStrictEqual(plain)
  })
})

describe('picking and checking a task', () => {
  const base = { prompt: '', seed: 1, width: 1, height: 1, qwenReferences: ['a.png'] } as GenerationParams
  const ready = { upscale: true, 'cut-out': true }
  const ctx = (over: Partial<Parameters<typeof taskProblem>[1]> = {}) => ({ model: 'qwen21-edit' as const, marked: false, toolReady: ready, ...over })

  it('reads the task of an old job from its chip', () => {
    expect(taskOf({ editChip: 'sheet' })).toBe('sheet')
    expect(taskOf({ editChip: 'bfs' })).toBe('bfs')
    expect(taskOf({})).toBe('change')
    expect(taskOf({ editTask: 'relight', editChip: undefined })).toBe('relight')
  })
  // Review Focus 3: a tool renders once, on the whole picture.
  // The tool graph itself ignores Where (picture-tools.test); Where stays the user's for the next task.
  it('makes a tool one version and leaves Where alone', () => {
    const t = pickTask({ ...base, versions: 3, editWhere: 'area' }, 'upscale', [])
    expect(t).toMatchObject({ editTask: 'upscale', versions: 1 })
    expect('editWhere' in t).toBe(false)
  })
  // Final review #5: Relight to look, back to Change something — the marked area is still the Where.
  it('does not turn Where to the whole picture for a whole-picture task', () => {
    expect('editWhere' in pickTask({ ...base, editWhere: 'area' }, 'relight', [])).toBe(false)
  })
  it('lights Marked area for Remove object and leaves Where alone for Change', () => {
    expect(pickTask(base, 'remove-object', []).editWhere).toBe('area')
    expect('editWhere' in pickTask({ ...base, editWhere: 'area' }, 'change', [])).toBe(false)
  })
  it('keeps the chip on Qwen only', () => {
    expect(pickTask(base, 'sheet', ['sheet', 'bfs'])).toMatchObject({ editTask: 'sheet', editChip: 'sheet' })
    expect(pickTask(base, 'sheet', [])).toMatchObject({ editTask: 'sheet', editChip: undefined })
  })
  it('keeps the words, but not a chip text left in the box', () => {
    expect(pickTask({ ...base, prompt: 'warm light' }, 'relight', []).prompt).toBe('warm light')
    expect(pickTask({ ...base, prompt: QWEN21_SHEET_PROMPT, editChip: 'sheet' }, 'change', ['sheet', 'bfs'])).toMatchObject({ prompt: '', editChip: undefined })
  })

  // Review Focus 5: what is missing, said; tasks without words go.
  it('says what a task is missing', () => {
    expect(taskProblem({ ...base, editTask: 'angle' }, ctx({ model: 'moss-edit' }))).toBe('MOSS Edit cannot change the camera angle')
    expect(taskProblem({ ...base, editTask: 'change' }, ctx())).toBe('Say what to change first')
    expect(taskProblem({ ...base, editTask: 'weather', prompt: '  ' }, ctx())).toBe('Add words to steer Weather')
    expect(taskProblem({ ...base, editTask: 'outfit' }, ctx())).toBe('Add the outfit as picture 2')
    expect(taskProblem({ ...base, editTask: 'bfs' }, ctx())).toBe('Add the head to bring in (picture 2)')
    expect(taskProblem({ ...base, editTask: 'remove-object', prompt: 'the axe' }, ctx({ model: 'klein-edit' }))).toBe('Mark what to remove on the picture first')
    expect(taskProblem({ ...base, editTask: 'remove-object', prompt: 'the axe' }, ctx())).toBe('Did not remove it in our tests: pick FLUX 3 Klein Edit')
    expect(taskProblem({ ...base, editTask: 'cut-out' }, ctx({ toolReady: { ...ready, 'cut-out': false } }))).toBe('Cut out needs BiRefNet: download it under What to do')
    expect(taskProblem({ ...base, editTask: 'upscale' }, ctx({ toolReady: { ...ready, upscale: false } }))).toMatch(/^Upscale needs the 4x-UltraSharp upscaler/)
  })
  it('lets tasks without words go', () => {
    expect(taskProblem({ ...base, editTask: 'face-closeup' }, ctx())).toBeNull()
    expect(taskProblem({ ...base, editTask: 'upscale' }, ctx())).toBeNull()
    expect(taskProblem({ ...base, editTask: 'remove-object', prompt: 'the axe' }, ctx({ model: 'klein-edit', marked: true }))).toBeNull()
  })

  // Final review #1: a prefill or link brings its own task; the form's task must not survive it.
  it('lets an arriving job bring its own task', () => {
    const form = { ...base, editTask: 'relight', editChip: 'bfs', prompt: 'warm light' } as GenerationParams
    const oldSheet = arriving(form, { editChip: 'sheet', prompt: QWEN21_SHEET_PROMPT, qwenReferences: ['a.png'] })
    expect(taskOf(oldSheet)).toBe('sheet')
    expect(editTaskPrompt({ ...oldSheet, editTask: taskOf(oldSheet) })).toBe(QWEN21_SHEET_PROMPT)
    // A job reloaded from the queue history has no editChip key (JSON drops undefined).
    expect(arriving(form, { editTask: 'relight', prompt: 'warm' }).editChip).toBeUndefined()
  })
  // 3b final review #1: the task settings arrive with the job (or as their defaults), never as the form's last.
  it('lets an arriving job bring its own Expand amount, shape, light and camera', () => {
    const form = { ...base, editTask: 'expand', expandBy: 50, newShape: '1:1', editPad: { left: 8, top: 8, right: 8, bottom: 8 },
      editRelight: { from: 'left', colour: 'neon', strength: 'hard' }, editCamera: { turn: 90, height: 'eye', distance: 'same' } } as GenerationParams
    const p = arriving(form, { editTask: 'expand', prompt: 'more beach' })
    for (const k of ['expandBy', 'newShape', 'editPad', 'editRelight', 'editCamera'] as const) expect(p[k], k).toBeUndefined()
    expect(arriving(form, { editTask: 'expand', expandBy: 10 }).expandBy).toBe(10)
  })
  it('stamps every task its own setting, so a job records what it rendered', () => {
    const size = { w: 575, h: 840 }
    expect(jobFields({ ...base, editTask: 'expand' }, size)).toMatchObject({ expandBy: 25 })
    expect(jobFields({ ...base, editTask: 'new-shape' }, size)).toMatchObject({ newShape: '16:9' })
    expect(jobFields({ ...base, editTask: 'angle', prompt: 'from her left' }, undefined)).toMatchObject({ editCamera: CAMERA_DEFAULT })
    expect(jobFields({ ...base, editTask: 'change', expandBy: 50, newShape: '1:1', editCamera: CAMERA_DEFAULT }, undefined)) // strict: the keys are there, cleared
      .toStrictEqual({ editRelight: undefined, editPad: undefined, expandBy: undefined, newShape: undefined, editCamera: undefined })
  })
  // Final review #2: the chip follows the task, never the other way round.
  it('derives the chip from the task and the preset', () => {
    const qwenChips = ['sheet', 'bfs'] as const
    expect(taskFields({ editTask: 'relight', editChip: 'bfs' }, [...qwenChips])).toEqual({ editTask: 'relight', editChip: undefined })
    expect(taskFields({ editChip: 'sheet' }, [...qwenChips])).toEqual({ editTask: 'sheet', editChip: 'sheet' })
    expect(taskFields({ editTask: 'sheet' }, [])).toEqual({ editTask: 'sheet', editChip: undefined })
  })

  // Review Focus 2: a model that does not offer the task.
  it('falls back to Change something on a model without the task, and says why', () => {
    expect(taskFallback({ ...base, editTask: 'angle' }, 'moss-edit'))
      .toEqual({ params: { editTask: 'change' }, reason: 'MOSS Edit cannot change the camera angle' })
    expect(taskFallback({ ...base, editTask: 'angle' }, 'klein-edit')).toBeNull()
    expect(taskFallback({ ...base, editTask: 'angle' }, 'sdxl')).toBeNull()
  })
})


describe('editPad', () => {
  const viking = { w: 575, h: 840 }
  it('grows every side by the percent, in multiples of 8', () => {
    expect(editPad({ editTask: 'expand', expandBy: 25 }, viking)).toEqual({ left: 144, right: 144, top: 208, bottom: 208 })
    expect(editPad({ editTask: 'expand' }, viking)).toEqual({ left: 144, right: 144, top: 208, bottom: 208 }) // default 25
  })
  it('pads to the shape, centred, never crops', () => {
    expect(editPad({ editTask: 'new-shape', newShape: '16:9' }, viking)).toEqual({ left: 456, right: 464, top: 0, bottom: 0 })
    expect(editPad({ editTask: 'new-shape', newShape: '9:16' }, viking)).toEqual({ left: 0, right: 0, top: 88, bottom: 96 })
    expect(editPad({ editTask: 'new-shape', newShape: '1:1' }, viking)).toEqual({ left: 136, right: 128, top: 0, bottom: 0 })
  })
  it('is null when the picture already has the shape, and for other tasks', () => {
    expect(editPad({ editTask: 'new-shape', newShape: '16:9' }, { w: 1920, h: 1080 })).toBeNull()
    expect(editPad({ editTask: 'new-shape', newShape: '16:9' }, { w: 1910, h: 1080 })).toBeNull() // within 1 %
    expect(editPad({ editTask: 'relight' }, viking)).toBeNull()
    // A small picture just outside the 1 %: 3 px of room rounds to no border at all (3b review minor).
    expect(editPad({ editTask: 'new-shape', newShape: '3:2' }, { w: 222, h: 150 })).toBeNull()
  })
  // Review Focus 2: no odd-sized side reaches ImagePadForOutpaint.
  it('keeps every side a multiple of 8 on odd sizes', () => {
    for (const t of [{ editTask: 'expand' as const, expandBy: 10 }, { editTask: 'new-shape' as const, newShape: '3:2' as const }]) {
      const pad = editPad(t, { w: 575, h: 841 })!
      for (const v of Object.values(pad)) expect(v % 8).toBe(0)
    }
  })
})

describe('relightWords / cameraWords', () => {
  it('writes the light', () => {
    expect(relightWords(RELIGHT_DEFAULT)).toBe('Warm golden-hour light from the upper right.')
    expect(relightWords({ from: 'left', colour: 'daylight', strength: 'soft' })).toBe('Soft, diffuse neutral daylight from the left, with soft shadows.')
    expect(relightWords({ from: 'front', colour: 'neon', strength: 'hard' })).toBe('Hard pink and blue neon light from the front, with crisp shadows.')
    expect(relightWords({ from: 'below', colour: 'blue', strength: 'medium' })).toBe('Cool blue-hour light from below.')
  })
  it('writes the camera move, nothing when neutral', () => {
    expect(cameraWords(CAMERA_DEFAULT)).toBe('')
    expect(cameraWords({ turn: 45, height: 'below', distance: 'same' })).toBe('Orbit the camera 45 degrees to the right around the subject; view from a low angle, looking up.')
    expect(cameraWords({ turn: -90, height: 'eye', distance: 'farther' })).toBe('Orbit the camera 90 degrees to the left around the subject, to a side view; move the camera farther back.')
    expect(cameraWords({ turn: 180, height: 'above', distance: 'closer' })).toBe('Orbit the camera 180 degrees around the subject, to a view from behind; view from a high angle, looking down; move the camera closer.')
    expect(cameraWords({ turn: -135, height: 'eye', distance: 'same' })).toBe('Orbit the camera 135 degrees to the left around the subject, to a three-quarter view from behind.')
  })
})

describe('composition with controls', () => {
  const base = { prompt: '', seed: 1, width: 1, height: 1, qwenReferences: ['a.png'] } as GenerationParams
  const ctx = { model: 'qwen21-edit' as const, marked: false, toolReady: { upscale: true, 'cut-out': true } }
  it('puts the controls before the user words', () => {
    expect(editTaskPrompt({ editTask: 'relight', prompt: 'keep the candle', editRelight: RELIGHT_DEFAULT }))
      .toBe(`${TASK_INSTRUCTIONS.relight} Warm golden-hour light from the upper right. keep the candle`)
    expect(editTaskPrompt({ editTask: 'angle', prompt: '', editCamera: { turn: 45, height: 'eye', distance: 'same' } }))
      .toBe(`${TASK_INSTRUCTIONS.angle} Orbit the camera 45 degrees to the right around the subject.`)
    expect(editTaskPrompt({ editTask: 'expand', prompt: 'more beach' })).toBe(`${EXPAND_FILL} more beach`)
  })
  // Review Focus 5: without a stamped setting the prompt is what it was in 3a.
  it('leaves prompts without a task or a setting alone (Film API, old jobs)', () => {
    expect(editTaskPrompt({ prompt: 'Relight it', editRelight: RELIGHT_DEFAULT })).toBe('Relight it')
    expect(editTaskPrompt({ editTask: 'relight', prompt: 'warm light from the left' })).toBe(`${TASK_INSTRUCTIONS.relight} warm light from the left`)
  })
  it('stamps the light and the border a job renders with', () => {
    expect(jobFields({ ...base, editTask: 'relight' }, { w: 575, h: 840 })).toEqual({ editRelight: RELIGHT_DEFAULT, editPad: undefined })
    expect(jobFields({ ...base, editTask: 'expand', expandBy: 10 }, { w: 575, h: 840 }).editPad).toEqual({ left: 56, right: 56, top: 88, bottom: 88 })
    expect(jobFields({ ...base, editTask: 'change', editPad: { left: 8, top: 8, right: 8, bottom: 8 } }, undefined)).toEqual({ editRelight: undefined, editPad: undefined })
  })
  // Review Focus 3.
  it('asks for a camera move or words', () => {
    const p = { ...base, editTask: 'angle' } as GenerationParams
    expect(taskProblem(p, ctx)).toBe('Move the camera first, or say how')
    expect(taskProblem({ ...p, editCamera: { turn: 45, height: 'eye', distance: 'same' } }, ctx)).toBeNull()
    expect(taskProblem({ ...p, prompt: 'from her left' }, ctx)).toBeNull()
  })
  // Review Focus 1.
  it('lets Relight go without words, and refuses a shape the picture already has', () => {
    expect(taskProblem({ ...base, editTask: 'relight' }, ctx)).toBeNull()
    expect(taskProblem({ ...base, editTask: 'new-shape', newShape: '16:9' }, { ...ctx, size: { w: 1920, h: 1080 } })).toBe('The picture already has this shape')
    expect(taskProblem({ ...base, editTask: 'new-shape', newShape: '16:9' }, { ...ctx, size: { w: 575, h: 840 } })).toBeNull()
  })
  it('keeps MOSS off the border tasks', () => {
    for (const id of ['expand', 'new-shape'] as const) expect(editTaskById(id).offers['moss-edit']).toBe('MOSS Edit cannot change the framing')
  })
  // The owner's verdicts on the 3b sheet (2026-11-26): Klein never filled the border, H3 about half the time.
  it('says why Klein and H3 do not offer the border tasks', () => {
    for (const id of ['expand', 'new-shape'] as const) {
      expect(editTaskById(id).offers['klein-edit']).toBe('FLUX 3 Klein Edit did not fill the border in our tests')
      expect(editTaskById(id).offers['h3-image-edit']).toBe('H3 Image Edit filled the border only about half the time in our tests')
    }
  })
  // Klein barely moved at 45 degrees and ignored height (owner: grey those, keep the big turns and distance).
  it('refuses the camera settings Klein failed, with the reason', () => {
    const klein = { ...ctx, model: 'klein-edit' as const }
    const cam = (c: Partial<typeof CAMERA_DEFAULT>) => ({ ...base, editTask: 'angle', editCamera: { ...CAMERA_DEFAULT, ...c } }) as GenerationParams
    expect(CAMERA_AVOID).toEqual({ 'klein-edit': { turn: [45, -45], height: ['below', 'above'], why: 'Barely moved on FLUX 3 Klein Edit in our tests' } })
    expect(taskProblem(cam({ turn: 45 }), klein)).toBe('45° right: barely moved on FLUX 3 Klein Edit in our tests')
    expect(taskProblem(cam({ turn: 90, height: 'above' }), klein)).toBe('From above: barely moved on FLUX 3 Klein Edit in our tests')
    expect(taskProblem(cam({ turn: 90, distance: 'farther' }), klein)).toBeNull()
    expect(taskProblem(cam({ turn: 45, height: 'below' }), ctx)).toBeNull() // Qwen does every setting
  })
})

describe('snapTurn / turnLabel', () => {
  it('snaps any angle to the 45 degree stops, straight behind as 180', () => {
    expect([0, 20, 23, -23, 89, 170, -170, 180, -180, 250, -250, 359].map(snapTurn)).toEqual([0, 0, 45, -45, 90, 180, 180, 180, 180, -90, 90, 0])
  })
  it('names the turn', () => {
    expect([0, 45, -90, 180, -135].map(turnLabel)).toEqual(['Front', '45° right', '90° left', 'Behind', '135° left'])
  })
})

describe('a link names a task (?task=, Film Studio)', () => {
  it('takes a task that starts from picture 1, nothing else', () => {
    expect(linkTask('face-closeup')).toBe('face-closeup')
    expect(linkTask('weather')).toBe('weather')
    expect(linkTask('bfs')).toBeNull()
    expect(linkTask('outfit')).toBeNull()
    expect(linkTask('constructor')).toBeNull()
    expect(linkTask(null)).toBeNull()
  })
})
