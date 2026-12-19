import { describe, expect, it, vi } from 'vitest'
import {
  appendSteps, branchedFrom, currentStep, parentStep, startHistory, stepBy, syncPictureOne, syncSeenAfter, useEditHistory,
  EMPTY_HISTORY, useEditVideoHistory, EDIT_VIDEO_HISTORY_KEY,
} from './edit-history'

describe('edit history', () => {
  it('starts with one Original step that is current', () => {
    const h = startHistory('a.png', 's1')
    expect(h.steps).toEqual([{ id: 's1', file: 'a.png', label: 'Original' }])
    expect(h.currentId).toBe('s1')
  })
  it('appends and makes the given step current', () => {
    const h = appendSteps(startHistory('a.png', 's1'), [{ id: 's2', file: 'b.png', label: 'Red jacket', parentId: 's1', jobId: 'j1' }], 's2')
    expect(h.steps.map((s) => s.id)).toEqual(['s1', 's2'])
    expect(currentStep(h)?.file).toBe('b.png')
  })
  it('drops the oldest steps past 50 and keeps the current one', () => {
    let h = startHistory('f0.png', 's0')
    for (let i = 1; i <= 50; i++) h = appendSteps(h, [{ id: `s${i}`, file: `f${i}.png`, label: `${i}`, parentId: `s${i - 1}` }], `s${i}`)
    expect(h.steps).toHaveLength(50)
    expect(h.steps[0].id).toBe('s1')
    expect(currentStep(h)?.id).toBe('s50')
    expect(parentStep(h, h.steps[0])).toBeUndefined() // its parent s0 was dropped
  })
  // B-29: an edit made from an older step lands at the end and said nothing about it.
  it('names the step a branch was made from; a step after its own parent needs no name', () => {
    const step = (id: string, parentId?: string) => ({ id, file: `${id}.png`, label: id, parentId })
    const h = appendSteps(startHistory('a.png', 's0'), [step('s1', 's0'), step('s2', 's1'), step('s3', 's1'), step('s4', 's0'), step('s5', 'gone')], 's5')
    expect(h.steps.map((_, i) => branchedFrom(h, i))).toEqual([null, null, null, 'from 1', 'from Original', null])
  })
  it('moves back and forward in list order, clamped', () => {
    const h = appendSteps(startHistory('a.png', 's1'), [{ id: 's2', file: 'b.png', label: 'x' }], 's2')
    expect(stepBy(h, -1).currentId).toBe('s1')
    expect(stepBy(stepBy(h, -1), -1).currentId).toBe('s1')
    expect(stepBy(h, 1).currentId).toBe('s2')
  })
})

describe('syncPictureOne', () => {
  const h = appendSteps(startHistory('a.png', 's1'), [{ id: 's2', file: 'b.png', label: 'x', parentId: 's1' }], 's2')
  it('does nothing when the form already shows the current step', () =>
    expect(syncPictureOne(h, {}, 'b.png')).toEqual({ kind: 'none' }))
  it('goes to a step when the form names a file the history has (Regenerate)', () =>
    expect(syncPictureOne(h, { pictureOne: 'b.png', currentFile: 'b.png' }, 'a.png')).toEqual({ kind: 'goto', id: 's1' }))
  it('starts a new history for a new picture 1', () =>
    expect(syncPictureOne(h, { pictureOne: 'b.png', currentFile: 'b.png' }, 'new.png')).toEqual({ kind: 'start', file: 'new.png' }))
  it('clears when picture 1 is removed', () =>
    expect(syncPictureOne(h, { pictureOne: 'b.png', currentFile: 'b.png' }, undefined)).toEqual({ kind: 'clear' }))
  it('makes the form follow when the history moved', () =>
    expect(syncPictureOne(stepBy(h, -1), { pictureOne: 'b.png', currentFile: 'b.png' }, 'b.png')).toEqual({ kind: 'follow', file: 'a.png' }))
})

// What the form's sync effect records after acting comes from the History it decided on, never the live store:
// a step kept between that render and the effect must still be seen as new, so picture 1 follows it (part 1 minor).
describe('syncSeenAfter', () => {
  const h = appendSteps(startHistory('a.png', 's1'), [{ id: 's2', file: 'b.png', label: 'x', parentId: 's1' }], 's2')
  it('records what each action leaves', () => {
    expect(syncSeenAfter(h, { kind: 'none' }, 'b.png')).toEqual({ pictureOne: 'b.png', currentFile: 'b.png' })
    expect(syncSeenAfter(h, { kind: 'start', file: 'n.png' }, 'n.png')).toEqual({ pictureOne: 'n.png', currentFile: 'n.png' })
    expect(syncSeenAfter(h, { kind: 'clear' }, undefined)).toEqual({ pictureOne: undefined, currentFile: undefined })
    expect(syncSeenAfter(h, { kind: 'goto', id: 's1' }, 'a.png')).toEqual({ pictureOne: 'a.png', currentFile: 'a.png' })
    expect(syncSeenAfter(stepBy(h, -1), { kind: 'follow', file: 'a.png' }, 'b.png')).toEqual({ pictureOne: 'a.png', currentFile: 'a.png' })
  })
  it('a step kept after the decision is still a change the next sync follows', () => {
    const seen = syncSeenAfter(h, { kind: 'none' }, 'b.png')
    const kept = appendSteps(h, [{ id: 's3', file: 'c.png', label: 'y', parentId: 's2' }], 's3')
    expect(syncPictureOne(kept, seen, 'b.png')).toEqual({ kind: 'follow', file: 'c.png' })
  })
})

describe('useEditHistory.keep', () => {
  it('parents kept versions on the step they were made from, not the current one', () => {
    // history a(s1) → b(s2); the user went back to s1 while versions of b rendered
    useEditHistory.setState({ history: stepBy(appendSteps(startHistory('a.png', 's1'), [{ id: 's2', file: 'b.png', label: 'x', parentId: 's1' }], 's2'), -1) })
    useEditHistory.getState().keep([{ jobId: 'j1', file: 'c.png', label: 'y' }], 'b.png', 'j1')
    const h = useEditHistory.getState().history
    expect(currentStep(h)?.file).toBe('c.png')
    expect(parentStep(h, currentStep(h)!)?.file).toBe('b.png')
  })
  // Before / After lays the parent inside an Expand / New shape border; the step must know it after its job is cleared.
  it('keeps the Expand border on the step', () => {
    useEditHistory.setState({ history: startHistory('a.png', 's1') })
    const pad = { left: 8, top: 0, right: 16, bottom: 0 }
    useEditHistory.getState().keep([{ jobId: 'j1', file: 'c.png', label: 'y', pad }], 'a.png', 'j1')
    expect(currentStep(useEditHistory.getState().history)?.pad).toEqual(pad)
    useEditHistory.getState().continueWith('d.png', 'z', 'c.png', pad)
    expect(currentStep(useEditHistory.getState().history)?.pad).toEqual(pad)
  })
  it('keeps nothing when the picture it was made from is not in this History', () => {
    // an upload finished after the user put a new picture into slot 1
    useEditHistory.setState({ history: startHistory('new.png', 's9') })
    useEditHistory.getState().keep([{ jobId: 'j1', file: 'c.png', label: 'y' }], 'old.png', 'j1')
    expect(useEditHistory.getState().history.steps.map((s) => s.file)).toEqual(['new.png'])
  })
  it('keeps a job only once', () => {
    useEditHistory.setState({ history: startHistory('a.png', 's1') })
    useEditHistory.getState().keep([{ jobId: 'j1', file: 'c.png', label: 'y' }], 'a.png', 'j1')
    useEditHistory.getState().keep([{ jobId: 'j1', file: 'c2.png', label: 'y' }], 'a.png', 'j1')
    expect(useEditHistory.getState().history.steps).toHaveLength(2)
  })
})

describe('useEditHistory: a replaced History can come back', () => {
  const two = () => appendSteps(startHistory('a.png', 's1'), [{ id: 's2', file: 'b.png', label: 'x', parentId: 's1' }], 's2')
  it('a new picture 1 keeps the History it replaced, and Undo brings it back', () => {
    useEditHistory.setState({ history: two(), previous: null })
    useEditHistory.getState().start('new.png')
    expect(useEditHistory.getState().previous?.steps).toHaveLength(2)
    useEditHistory.getState().restorePrevious()
    expect(currentStep(useEditHistory.getState().history)?.file).toBe('b.png')
    expect(useEditHistory.getState().previous).toBeNull()
  })
  it('removing picture 1 keeps the History too', () => {
    useEditHistory.setState({ history: two(), previous: null })
    useEditHistory.getState().clear()
    expect(useEditHistory.getState().history.steps).toHaveLength(0)
    expect(useEditHistory.getState().previous?.steps).toHaveLength(2)
  })
})

describe('useEditHistory.continueWith', () => {
  const two = () => appendSteps(startHistory('a.png', 's1'), [{ id: 's2', file: 'b.png', label: 'x', parentId: 's1' }], 's2')
  it('starts a History when there is none', () => {
    useEditHistory.setState({ history: { steps: [], currentId: null } })
    useEditHistory.getState().continueWith('r.png', 'red')
    expect(useEditHistory.getState().history.steps.map((s) => [s.file, s.label])).toEqual([['r.png', 'Original']])
  })
  it('hangs it on the step it was made from, even when another is current', () => {
    useEditHistory.setState({ history: stepBy(two(), -1) })
    useEditHistory.getState().continueWith('r.png', 'red', 'b.png')
    const h = useEditHistory.getState().history
    expect(currentStep(h)?.file).toBe('r.png')
    expect(parentStep(h, currentStep(h)!)?.file).toBe('b.png')
  })
  it('hangs it on the current step when its source is unknown', () => {
    useEditHistory.setState({ history: stepBy(two(), -1) })
    useEditHistory.getState().continueWith('r.png', 'red', 'gone.png')
    const h = useEditHistory.getState().history
    expect(parentStep(h, currentStep(h)!)?.file).toBe('a.png')
  })
})


describe('the Edit Video History', () => {
  it('the two pages keep separate histories', () => {
    useEditHistory.setState({ history: EMPTY_HISTORY })
    useEditVideoHistory.getState().start('c.mp4 [output]')
    expect(useEditHistory.getState().history.steps).toEqual([])
  })
  it('a cut step remembers where it starts in its parent', () => {
    const s = useEditVideoHistory.getState(); s.start('c.mp4 [output]')
    s.continueWith('cut.mp4 [output]', 'Cut', 'c.mp4 [output]', undefined, 3.5)
    expect(currentStep(useEditVideoHistory.getState().history)).toMatchObject({ file: 'cut.mp4 [output]', startInParent: 3.5 })
  })
})

describe('Edit with AI: the Video Editing handle (part 5)', () => {
  const handle = { projectId: 'p1', clipId: 'c1' }
  it('a History started with a handle keeps it past the step cap and a reload', () => {
    const saved = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) })
    const s = useEditVideoHistory.getState()
    s.start('cut.mp4 [output]', handle)
    for (let i = 0; i < 60; i++) {
      s.continueWith(`e${i}.mp4 [output]`, 'Edit', undefined)
    }
    const h = useEditVideoHistory.getState().history
    expect(h.steps).toHaveLength(50)
    expect(h.videoEditing).toEqual(handle)
    expect(JSON.parse(localStorage.getItem(EDIT_VIDEO_HISTORY_KEY)!).videoEditing).toEqual(handle)
    vi.unstubAllGlobals()
  })
  it('a History started without one, or set to none, has none', () => {
    const s = useEditVideoHistory.getState()
    s.start('cut.mp4 [output]', handle)
    s.start('other.mp4 [output]')
    expect(useEditVideoHistory.getState().history.videoEditing).toBeUndefined()
    s.setVideoEditing(handle)
    expect(useEditVideoHistory.getState().history.videoEditing).toEqual(handle)
    s.setVideoEditing(undefined)
    expect(useEditVideoHistory.getState().history.videoEditing).toBeUndefined()
  })
})
