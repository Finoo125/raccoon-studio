import { describe, expect, test, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { ClipGrade, MovieAsset, MovieProject } from '@/types/movie'
import { relayoutVideo } from '@/lib/video-edit/timeline'
import { initialEditorState, type EditorState } from './editor-state'
import { createEditorActions } from './editor-actions'

function setup(locked = false) {
  const project: MovieProject = relayoutVideo({
    version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '',
    settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
    assets: [{ id: 'a', kind: 'video', source: 'gallery', path: '/a.mp4', filename: 'a.mp4', durationSec: 10, hasAudio: true }],
    tracks: [{ id: 'v', kind: 'video', locked, clips: [
      { id: 'A', assetId: 'a', startSec: 0, inSec: 0, outSec: 4, volume: 1 },
      { id: 'B', assetId: 'a', startSec: 0, inSec: 0, outSec: 4, volume: 1 },
    ] }],
  })
  const store = createStore<EditorState>()(() => initialEditorState(project))
  return { store, actions: createEditorActions(store) }
}
const video = (s: EditorState) => s.editorModel.tracks.find((t) => t.kind === 'video')!.clips

/** Video A·B plus a Music track (clip M over 0–6 s) and an empty Clip sound track; `lock` names the locked tracks. */
function setupTracks(lock: ('v' | 'music' | 'sound')[]) {
  const project: MovieProject = relayoutVideo({
    version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '',
    settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
    assets: [{ id: 'a', kind: 'video', source: 'gallery', path: '/a.mp4', filename: 'a.mp4', durationSec: 10, hasAudio: true }],
    tracks: [
      { id: 'v', kind: 'video', locked: lock.includes('v'), clips: [
        { id: 'A', assetId: 'a', startSec: 0, inSec: 0, outSec: 4, volume: 1 },
        { id: 'B', assetId: 'a', startSec: 0, inSec: 0, outSec: 4, volume: 1 },
      ] },
      { id: 'sound', kind: 'audio', role: 'clip-sound', locked: lock.includes('sound'), clips: [] },
      { id: 'music', kind: 'audio', role: 'music', locked: lock.includes('music'), clips: [{ id: 'M', assetId: 'a', startSec: 0, inSec: 0, outSec: 6, volume: 1 }] },
    ],
  })
  const store = createStore<EditorState>()(() => initialEditorState(project))
  return { store, actions: createEditorActions(store) }
}
const trackClips = (s: EditorState, id: string) => s.editorModel.tracks.find((t) => t.id === id)!.clips
/** Nothing happened: the track's clips as they were, no undo step, nothing to save. */
function untouched(store: ReturnType<typeof setupTracks>['store'], id: string, before: unknown) {
  expect(trackClips(store.getState(), id)).toEqual(before)
  expect(store.getState().history.undoStack).toHaveLength(0)
  expect(store.getState().projectSync.dirty).toBe(false)
}

describe('sound of another clip (part 6)', () => {
  test("Sound of another clip plays that clip from its trim", () => {
    const { store, actions } = setupTracks([])
    expect(actions.trim('B', 'start', 1.5)).toBe(true)
    expect(actions.setSoundSource('A', 'clip', 'B')).toBe(true)
    const sound = trackClips(store.getState(), 'sound').find((c) => c.linkedTo === 'A')!
    expect(sound.inSec).toBe(1.5)
  })
})

describe('locks and no-op edits (part 6)', () => {
  test('split leaves a locked track alone', () => {
    const lockedVideo = setupTracks(['v'])
    const v = trackClips(lockedVideo.store.getState(), 'v')
    lockedVideo.actions.setPlayhead(2)
    expect(lockedVideo.actions.split()).toBe(false)
    untouched(lockedVideo.store, 'v', v)

    // A selection holding a clip of a locked track splits the rest only.
    const lockedMusic = setupTracks(['music'])
    const m = trackClips(lockedMusic.store.getState(), 'music')
    lockedMusic.actions.setPlayhead(2)
    lockedMusic.actions.selectClips(['A', 'M'])
    expect(lockedMusic.actions.split()).toBe(true)
    expect(video(lockedMusic.store.getState())).toHaveLength(3)
    expect(trackClips(lockedMusic.store.getState(), 'music')).toEqual(m)
  })

  test('insert, setTransition, setTransitionEverywhere, detachSound and crossfadeNearestCut leave a locked video track alone', () => {
    const { store, actions } = setupTracks(['v'])
    const v = trackClips(store.getState(), 'v')
    expect(actions.insertAssets(['a'], 1)).toBe(false)
    expect(actions.setTransition('B', { kind: 'fade', durationSec: 0.5 })).toBe(false)
    expect(actions.setTransitionEverywhere({ kind: 'fade', durationSec: 0.5 })).toBe(false)
    expect(actions.detachSound('A')).toBe(false)
    actions.setPlayhead(4)
    expect(actions.crossfadeNearestCut()).toBe(false)
    untouched(store, 'v', v)
  })

  test('detachSound onto a locked Clip sound track is refused', () => {
    const { store, actions } = setupTracks(['sound'])
    const v = trackClips(store.getState(), 'v')
    expect(actions.detachSound('A')).toBe(false)
    untouched(store, 'v', v)
    expect(trackClips(store.getState(), 'sound')).toEqual([])
  })

  test('a locked track whose clips were dragged out of order does not block video edits (final review #1)', () => {
    const { store, actions } = setupTracks([])
    // A second song at 8 s, then the first dragged past it: the Music track's clips are no longer in time order.
    store.setState((s) => ({ editorModel: { ...s.editorModel, tracks: s.editorModel.tracks.map((t) => (t.id !== 'music' ? t : { ...t, clips: [...t.clips, { id: 'M2', assetId: 'a', startSec: 8, inSec: 0, outSec: 1, volume: 1 }] })) } }))
    expect(actions.moveClipTo('M', 10)).toBe(true)
    actions.setTrackFlag('music', 'locked', true)
    actions.setPlayhead(2)
    expect(actions.split()).toBe(true)
    expect(actions.setTransition(video(store.getState())[1].id, { kind: 'fade', durationSec: 0.5 })).toBe(true)
  })

  test('a title on a locked Text track follows its clip, so edits before it still work (final review #4)', () => {
    const { store, actions } = setupTracks([])
    actions.setPlayhead(5)
    expect(actions.addTitle('Hello')).toBe(true)
    const text = store.getState().editorModel.tracks.find((t) => t.kind === 'text')!
    actions.setTrackFlag(text.id, 'locked', true)
    const before = trackClips(store.getState(), text.id)[0]
    expect(actions.trim('A', 'end', -1)).toBe(true)
    const after = trackClips(store.getState(), text.id)[0]
    expect(after.startSec).toBeCloseTo(before.startSec - 1)
    expect(actions.setTransition('B', { kind: 'fade', durationSec: 0.5 })).toBe(true)
    // Editing the title itself is still refused.
    expect(actions.setTitle(before.id, { text: 'Changed' })).toBe(false)
  })

  test('a split refused by a lock says so (final review #4)', () => {
    const { actions } = setupTracks(['v'])
    actions.setPlayhead(2)
    expect(actions.split()).toBe(false)
    expect(actions.refusedByLock()).toBe(true)
    const open = setupTracks([])
    open.actions.setPlayhead(0.01) // too close to the clip's start to split
    expect(open.actions.split()).toBe(false)
    expect(open.actions.refusedByLock()).toBe(false)
  })

  test('a no-op setTransition adds no undo step and keeps the project saved', () => {
    const { store, actions } = setupTracks([])
    const v = trackClips(store.getState(), 'v')
    expect(actions.setTransition('B', null)).toBe(false)
    untouched(store, 'v', v)
  })
})

describe('editor actions', () => {
  test('split then undo restores the clip', () => {
    const { store, actions } = setup()
    actions.setPlayhead(2)
    expect(actions.split()).toBe(true)
    expect(video(store.getState())).toHaveLength(3)
    actions.undo()
    expect(video(store.getState()).map((c) => c.id)).toEqual(['A', 'B'])
  })

  test('setShape changes settings and keeps the clips', () => {
    const { store, actions } = setup()
    actions.setShape('9:16')
    expect(store.getState().editorModel.settings).toMatchObject({ shape: '9:16', width: 720, height: 1280, fps: 24 })
    expect(video(store.getState())).toHaveLength(2)
    actions.undo()
    expect(store.getState().editorModel.settings.shape).toBe('16:9')
  })

  test('trim on a locked track does nothing', () => {
    const { store, actions } = setup(true)
    expect(actions.trim('A', 'end', -1)).toBe(false)
    expect(video(store.getState())[1].startSec).toBe(4)
  })

  test('moveClipTo reorders by the drop position', () => {
    const { store, actions } = setup()
    expect(actions.moveClipTo('B', 0.5)).toBe(true)
    expect(video(store.getState()).map((c) => c.id)).toEqual(['B', 'A'])
  })

  test('trimTo moves an edge to a timeline time', () => {
    const { store, actions } = setup()
    expect(actions.trimTo('A', 'end', 3)).toBe(true)
    expect(video(store.getState())[1].startSec).toBe(3)
  })

  test('duplicate puts a copy of the clip right after it', () => {
    const { store, actions } = setup()
    expect(actions.duplicate('A')).toBe(true)
    const v = video(store.getState())
    expect(v).toHaveLength(3)
    expect(v[1]).toMatchObject({ assetId: 'a', inSec: 0, outSec: 4, startSec: 4 })
    expect(v[2].id).toBe('B')
  })

  test('crossfadeNearestCut fades the joint closest to the playhead (Ctrl+T)', () => {
    const { store, actions } = setup()
    actions.setPlayhead(4.3)
    expect(actions.crossfadeNearestCut()).toBe(true)
    expect(video(store.getState())[1].transitionIn).toEqual({ kind: 'fade', durationSec: 0.5 })
  })

  test('marks and the tool live in the session, not the undo history', () => {
    const { store, actions } = setup()
    actions.setPlayhead(1)
    actions.setMark('in')
    actions.setPlayhead(3)
    actions.setMark('out')
    actions.setTool('blade')
    expect(store.getState().session).toMatchObject({ markIn: 1, markOut: 3, tool: 'blade' })
    expect(store.getState().history.undoStack).toHaveLength(0)
  })

  test('insertAssetAt puts a clip at the joint nearest the drop', () => {
    const { store, actions } = setup()
    expect(actions.insertAssetAt('a', 'v', 4.2)).toBe(true)
    expect(video(store.getState())).toHaveLength(3)
    expect(video(store.getState())[0].id).toBe('A')
    expect(video(store.getState())[2].id).toBe('B')
  })
})

describe('grades (part 2)', () => {
  const warmer = (w: number) => (g: ClipGrade) => ({ ...g, adjustments: { ...g.adjustments, warmth: w } })
  const clip = (s: EditorState, id: string) => video(s).find((c) => c.id === id)!

  test('a slider drag with one gesture key is one undo step', () => {
    const { store, actions } = setup()
    for (const w of [5, 10, 15]) actions.setGrade(['A'], warmer(w), 'warmth')
    expect(clip(store.getState(), 'A').grade?.adjustments.warmth).toBe(15)
    actions.undo()
    expect(clip(store.getState(), 'A').grade).toBeUndefined()
  })

  test('endGesture starts a new step', () => {
    const { store, actions } = setup()
    actions.setGrade(['A'], warmer(5), 'warmth')
    actions.endGesture()
    actions.setGrade(['A'], warmer(10), 'warmth')
    actions.undo()
    expect(clip(store.getState(), 'A').grade?.adjustments.warmth).toBe(5)
  })

  test('setGrade skips clips on a locked track', () => {
    const { store, actions } = setup(true)
    expect(actions.setGrade(['A'], warmer(5))).toBe(false)
    expect(clip(store.getState(), 'A').grade).toBeUndefined()
  })

  test('a grade set back to neutral removes the field', () => {
    const { store, actions } = setup()
    actions.setGrade(['A'], warmer(5))
    actions.setGrade(['A'], warmer(0))
    expect('grade' in clip(store.getState(), 'A')).toBe(false)
  })

  test('copy then paste gives the other clip the same grade', () => {
    const { store, actions } = setup()
    actions.setGrade(['A'], (g) => ({ ...g, look: { id: 'noir', intensity: 0.5 } }))
    actions.copyGrade('A')
    actions.pasteGrade(['B'])
    expect(clip(store.getState(), 'B').grade).toEqual(clip(store.getState(), 'A').grade)
  })

  test('gradeAll gives every video clip the grade', () => {
    const { store, actions } = setup()
    actions.setGrade(['B'], (g) => ({ ...g, look: { id: 'vivid', intensity: 1 } }))
    actions.gradeAll('B')
    expect(clip(store.getState(), 'A').grade?.look.id).toBe('vivid')
  })

  test("a copied grade keeps each clip's own colour match (a match is fitted to that clip alone)", () => {
    const { store, actions } = setup()
    const mA = { gain: [1.1, 1, 0.9] as [number, number, number], offset: [2, 0, -2] as [number, number, number] }
    const mB = { gain: [0.9, 1, 1.1] as [number, number, number], offset: [-3, 1, 0] as [number, number, number] }
    actions.setGrade(['A'], (g) => ({ ...g, match: mA }))
    actions.setGrade(['B'], (g) => ({ ...g, look: { id: 'noir', intensity: 0.5 }, match: mB }))
    actions.gradeAll('B')
    expect(clip(store.getState(), 'A').grade).toMatchObject({ look: { id: 'noir' }, match: mA })
    actions.setGrade(['A'], ({ match: _m, ...g }) => g) // eslint-disable-line @typescript-eslint/no-unused-vars
    actions.copyGrade('B')
    actions.pasteGrade(['A'])
    expect(clip(store.getState(), 'A').grade?.look.id).toBe('noir')
    expect(clip(store.getState(), 'A').grade?.match).toBeUndefined()
  })

  const song: MovieAsset = { id: 'm', kind: 'audio', source: 'imported', path: '/m.wav', filename: 'm.wav', durationSec: 30, hasAudio: true }
  const music = (s: EditorState) => s.editorModel.tracks.filter((t) => t.role === 'music')

  test('a volume-line drag is one undo step', () => {
    const { store, actions } = setup()
    actions.setVolumePoints('A', [{ atSec: 1, gain: 1 }], 'line-A')
    actions.setVolumePoints('A', [{ atSec: 1, gain: 0.6 }], 'line-A')
    actions.setVolumePoints('A', [{ atSec: 1.2, gain: 0.4 }], 'line-A')
    actions.endGesture()
    expect(clip(store.getState(), 'A').volumePoints).toEqual([{ atSec: 1.2, gain: 0.4 }])
    actions.undo()
    expect(clip(store.getState(), 'A').volumePoints).toBeUndefined()
  })

  test('adding music makes the Music track once', () => {
    const { store, actions } = setup()
    actions.addAsset(song)
    const first = actions.addSound('m', 'music', 2.01)
    actions.addSound('m', 'music', 40)
    const tracks = music(store.getState())
    expect(tracks).toHaveLength(1)
    expect(tracks[0].clips.map((c) => [c.id === first, c.startSec, c.outSec])).toEqual([[true, 2, 30], [false, 40, 30]])
  })

  test('a sound file dropped on the video lane goes to Music', () => {
    const { store, actions } = setup()
    actions.addAsset(song)
    const v = store.getState().editorModel.tracks.find((t) => t.kind === 'video')!
    expect(actions.insertAssetAt('m', v.id, 3)).toBe(true)
    expect(video(store.getState())).toHaveLength(2)
    expect(music(store.getState())[0].clips[0]).toMatchObject({ assetId: 'm', startSec: 3 })
  })

  test('a level drag scales the line and is one undo step', () => {
    const { store, actions } = setup()
    actions.setVolumePoints('A', [{ atSec: 1, gain: 1 }, { atSec: 2, gain: 0.5 }])
    actions.setLevel('A', 0.5, 'level-A')
    actions.setLevel('A', 0.25, 'level-A')
    actions.endGesture()
    expect(clip(store.getState(), 'A')).toMatchObject({ volume: 0.25, volumePoints: [{ atSec: 1, gain: 0.25 }, { atSec: 2, gain: 0.125 }] })
    actions.undo()
    expect(clip(store.getState(), 'A')).toMatchObject({ volume: 1, volumePoints: [{ atSec: 1, gain: 1 }, { atSec: 2, gain: 0.5 }] })
  })

  test('ducking adds no undo step', () => {
    const { store, actions } = setup()
    actions.addAsset(song)
    const m = actions.addSound('m', 'music', 0)!
    const old = [{ atSec: 1, gain: 0.25, duck: true as const }]
    actions.applyDucking({ [m]: old })
    actions.moveClipTo(m, 2) // a user edit
    expect(actions.applyDucking({ [m]: [{ atSec: 3, gain: 0.25, duck: true }] })).toBe(true)
    expect(actions.applyDucking({ [m]: [{ atSec: 3, gain: 0.25, duck: true }] })).toBe(false) // unchanged: nothing to do
    actions.undo()
    const back = music(store.getState())[0].clips[0]
    expect([back.startSec, back.volumePoints]).toEqual([0, old])
  })

  test('a hand point added while ducking was measuring is kept', () => {
    const { store, actions } = setup()
    actions.addAsset(song)
    const m = actions.addSound('m', 'music', 0)!
    actions.setVolumePoints(m, [{ atSec: 5, gain: 0.5 }]) // made after the measurement had read the clip
    actions.applyDucking({ [m]: [{ atSec: 1, gain: 0.25, duck: true }] })
    expect(music(store.getState())[0].clips[0].volumePoints).toEqual([{ atSec: 1, gain: 0.25, duck: true }, { atSec: 5, gain: 0.5 }])
    actions.applyDucking({ [m]: [] })
    expect(music(store.getState())[0].clips[0].volumePoints).toEqual([{ atSec: 5, gain: 0.5 }])
  })

  test('a derived change adds no undo step', () => {
    const { store, actions } = setup()
    actions.setPlayhead(2)
    actions.split()
    expect(actions.setMeasuredLoudness({ lufs: -14.1, target: 'online', dynamic: false })).toBe(true)
    expect(store.getState().editorModel.sound.measured?.lufs).toBe(-14.1)
    expect(store.getState().projectSync.dirty).toBe(true)
    expect(store.getState().history.undoStack).toHaveLength(1)
    actions.undo()
    expect(video(store.getState()).map((c) => c.id)).toEqual(['A', 'B'])
  })

  test("undo restores the project's sound settings", () => {
    const { store, actions } = setup()
    expect(store.getState().editorModel.sound).toEqual({})
    expect(actions.setProjectSound({ loudness: 'tv' })).toBe(true)
    actions.setProjectSound({ denoise: true })
    expect(store.getState().editorModel.sound).toEqual({ loudness: 'tv', denoise: true })
    actions.undo()
    expect(store.getState().editorModel.sound).toEqual({ loudness: 'tv' })
    actions.undo()
    expect(store.getState().editorModel.sound).toEqual({})
  })
})

describe('speed actions (part 4)', () => {
  test('a speed drag is one undo step', () => {
    const { store, actions } = setup()
    actions.setSpeed('A', { rate: 1.5 }, 'drag')
    actions.setSpeed('A', { rate: 2 }, 'drag')
    expect(video(store.getState())[1].startSec).toBe(2)
    actions.undo()
    expect(video(store.getState())[0].speed).toBeUndefined()
    expect(video(store.getState())[1].startSec).toBe(4)
  })

  test("Freeze adds 2 s at the playhead's frame", () => {
    const { store, actions } = setup()
    actions.setPlayhead(1.01)
    expect(actions.addFreeze('A')).toBe(true)
    expect(video(store.getState())[0].freezes).toEqual([{ atSec: 1, durationSec: 2 }])
    expect(video(store.getState())[1].startSec).toBe(6)
  })
})

describe('made files (part 4)', () => {
  test('made files never add an undo step', () => {
    const { store, actions } = setup()
    actions.setDerived({ files: { k: '/cache/k.mp4' }, running: [], failed: {} })
    const s = store.getState()
    expect(s.session.derived.files).toEqual({ k: '/cache/k.mp4' })
    expect([s.history.undoStack.length, s.projectSync.dirty]).toEqual([0, false])
  })
})

describe('frame actions (part 4)', () => {
  const frame = (s: EditorState) => video(s)[0].frame

  test('four turns come back to none', () => {
    const { store, actions } = setup()
    for (let i = 0; i < 4; i++) actions.turnClip('A', 1)
    expect(frame(store.getState())?.turn).toBeUndefined()
    actions.turnClip('A', -1)
    expect(frame(store.getState())?.turn).toBe(3)
  })

  test('a crop drag is one undo step', () => {
    const { store, actions } = setup()
    actions.setFrame('A', { mode: 'crop' })
    expect(frame(store.getState())?.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    actions.setFrame('A', { crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }, 'crop-drag')
    actions.setFrame('A', { crop: { x: 0.2, y: 0.1, w: 0.5, h: 0.5 } }, 'crop-drag')
    actions.undo()
    expect(frame(store.getState())?.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  test('Follow the face on a hand crop is refused', async () => {
    const { store, actions } = setup()
    actions.setFrame('A', { mode: 'crop' })
    expect(await actions.followFace('A', true)).toEqual({ error: 'Follow the face moves a filled picture: choose Fill first' })
    expect(frame(store.getState())?.followFace).toBeUndefined()
  })
})

describe('Simple shape (part 4)', () => {
  test('a Simple shape change fills clips of another shape and leaves hand crops', () => {
    const project: MovieProject = relayoutVideo({
      version: 2, id: 'p', name: 'P', createdAt: '', modifiedAt: '',
      settings: { width: 1280, height: 720, fps: 24, shape: '16:9' },
      assets: [{ id: 'a', kind: 'video', source: 'gallery', path: '/a.mp4', filename: 'a.mp4', durationSec: 10, width: 800, height: 544, hasAudio: true }],
      tracks: [{ id: 'v', kind: 'video', clips: [
        { id: 'A', assetId: 'a', startSec: 0, inSec: 0, outSec: 4, volume: 1 },
        { id: 'B', assetId: 'a', startSec: 0, inSec: 0, outSec: 4, volume: 1, frame: { mode: 'crop', crop: { x: 0, y: 0, w: 0.5, h: 0.5 } } },
      ] }],
    })
    const store = createStore<EditorState>()(() => initialEditorState(project))
    const actions = createEditorActions(store)
    expect(actions.setShapeSimple('9:16')).toEqual(['A'])
    const [a, b] = video(store.getState())
    expect(store.getState().editorModel.settings).toMatchObject({ shape: '9:16', width: 720, height: 1280 })
    expect(a.frame).toEqual({ mode: 'fill', followFace: {} })
    expect(b.frame).toEqual({ mode: 'crop', crop: { x: 0, y: 0, w: 0.5, h: 0.5 } })
    actions.undo()
    expect([store.getState().editorModel.settings.shape, video(store.getState())[0].frame]).toEqual(['16:9', undefined])
  })
})


describe('finding a face again (B-55)', () => {
  test('asks for the part in the film, and a failure keeps the path there was', async () => {
    const { store, actions } = setup()
    const asked: unknown[] = []
    const answers = [{ status: 200, body: { path: [{ atSec: 0, x: 0.4, y: 0.3 }] } }, { status: 502, body: { error: 'ComfyUI is not reachable' } }]
    vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => { asked.push(JSON.parse(init.body)); const a = answers.shift()!; return new Response(JSON.stringify(a.body), { status: a.status }) })
    try {
      const { inSec, outSec } = video(store.getState())[0]
      expect(await actions.followFace('A', true)).toBeNull()
      expect(asked[0]).toMatchObject({ fromSec: inSec, toSec: outSec })
      expect(await actions.findFace('A')).toEqual({ error: 'ComfyUI is not reachable' })
      expect(video(store.getState())[0].frame?.followFace).toEqual({ path: [{ atSec: 0, x: 0.4, y: 0.3 }] })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('finding a face without SAM 3.1 (final review #8)', () => {
  test('a clip keeps waiting for its face, and finds it once SAM 3.1 is there', async () => {
    const { store, actions } = setup()
    const answers = [{ status: 409, body: { error: 'Follow the face needs SAM 3.1', missing: 'sam' } }, { status: 200, body: { path: [{ atSec: 0, x: 0.4, y: 0.3 }] } }]
    vi.stubGlobal('fetch', async () => { const a = answers.shift()!; return new Response(JSON.stringify(a.body), { status: a.status }) })
    try {
      expect(await actions.followFace('A', true)).toEqual({ error: 'Follow the face needs SAM 3.1', missing: 'sam' })
      expect(video(store.getState())[0].frame).toEqual({ mode: 'fill', followFace: {} })
      expect(await actions.findFace('A')).toBeNull()
      expect(video(store.getState())[0].frame?.followFace).toEqual({ path: [{ atSec: 0, x: 0.4, y: 0.3 }] })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('titles', () => {
  const title = (s: EditorState) => s.editorModel.tracks.find((t) => t.kind === 'text')?.clips[0]

  test('Text adds a title at the playhead and selects it; one undo takes it away', () => {
    const { store, actions } = setup()
    actions.setPlayhead(5)
    expect(actions.addTitle()).toBe(true)
    const t = title(store.getState())!
    expect(t).toMatchObject({ startSec: 5, linkedTo: 'B', title: { text: 'Title' } })
    expect(store.getState().session.selectedClipIds).toEqual([t.id])
    actions.undo()
    expect(title(store.getState())).toBeUndefined()
  })

  test('a title moves and trims freely and follows the clip under its start', () => {
    const { store, actions } = setup()
    actions.setPlayhead(1)
    actions.addTitle('Hi')
    const id = title(store.getState())!.id
    actions.moveClipTo(id, 6)
    expect(title(store.getState())).toMatchObject({ startSec: 6, linkedTo: 'B' })
    actions.trim(id, 'start', -2)
    expect(title(store.getState())).toMatchObject({ startSec: 4, inSec: 0, outSec: 5, linkedTo: 'B' })
    actions.trim(id, 'end', 1)
    expect(title(store.getState())!.outSec).toBe(6)
    actions.setTitle(id, { text: 'Rooftop' })
    expect(title(store.getState())!.title!.text).toBe('Rooftop')
  })
})

describe("Simple's title at the start", () => {
  test('typing is one undo step; clearing it removes the title', () => {
    const { store, actions } = setup()
    const title = () => store.getState().editorModel.tracks.find((t) => t.kind === 'text')?.clips[0]
    actions.setStartTitle('The')
    actions.setStartTitle('The last rooftop')
    expect(title()).toMatchObject({ startSec: 0, title: { text: 'The last rooftop' } })
    actions.undo()
    expect(title()).toBeUndefined()
    actions.setStartTitle('Rooftop')
    actions.endGesture()
    actions.setStartTitle('')
    expect(title()).toBeUndefined()
  })
})

describe('clips handed over by a way in (part 5)', () => {
  test('they go at the end in order with their assets, one undo step', () => {
    const { store, actions } = setup()
    const clipAsset = (id: string, durationSec: number) => ({ id, kind: 'video' as const, source: 'gallery' as const, path: `/o/${id}.mp4`, filename: `${id}.mp4`, durationSec, hasAudio: true })
    expect(actions.addClips([clipAsset('x', 3), clipAsset('y', 2)])).toBe(true)
    const v = video(store.getState())
    expect(v.map((c) => [c.assetId, c.startSec, c.outSec])).toEqual([['a', 0, 4], ['a', 4, 4], ['x', 8, 3], ['y', 11, 2]])
    actions.undo()
    expect(video(store.getState())).toHaveLength(2)
    expect(store.getState().editorModel.assets.map((a) => a.id)).toEqual(['a'])
  })

  test('a file already in the project is not added twice; its asset is reused', () => {
    const { store, actions } = setup()
    actions.addClips([{ id: 'dup', kind: 'video', source: 'gallery', path: '/a.mp4', filename: 'a.mp4', durationSec: 10, hasAudio: true }])
    expect(store.getState().editorModel.assets.map((a) => a.id)).toEqual(['a'])
    expect(video(store.getState()).map((c) => c.assetId)).toEqual(['a', 'a', 'a'])
  })
})

describe('save bookkeeping (long-film round, item 7)', () => {
  test('a save answer clears dirty only when it saved the current model, and keeps the file version as the next base', () => {
    const { store, actions } = setup()
    expect(store.getState().projectSync.base).toBe('')
    actions.setClipSound('A', { volume: 0.5 })
    const sent = store.getState().editorModel
    actions.setClipSound('A', { volume: 0.4 }) // an edit while that save was on its way
    actions.markSaved(sent, 'v1')
    expect(store.getState().projectSync).toMatchObject({ dirty: true, base: 'v1' })
    actions.markSaved(store.getState().editorModel, 'v2')
    expect(store.getState().projectSync).toMatchObject({ dirty: false, base: 'v2' })
  })
})
