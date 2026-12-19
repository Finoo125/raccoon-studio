import { describe, it, expect } from 'vitest'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { videoEditTaskById } from '@/lib/workflows/video-edit-tasks'
import { editVideoBlockReason, faceCheckedNone } from './edit-video-block'

const READY = { editReady: { vfx: true, style: true, head: true, person: true, ffp: true, viggle: true }, erosReady: true, ref2vReady: true, hybridReady: true, sparserefReady: true, prismReady: true }
const clip = {
  mode: 'edit', prompt: 'night, heavy rain', h3Checkpoint: 'prism', editSource: 'c.mp4 [output]',
  editSourceWidth: 608, editSourceHeight: 1056, editSourceFrames: 124, editSourceFps: 24,
} as VideoGenerationParams
const T = videoEditTaskById
const READY_EDIT = { ...clip } as VideoGenerationParams
const S = { install: READY }
const why = (p: VideoGenerationParams, id: Parameters<typeof T>[0], s: Partial<Parameters<typeof editVideoBlockReason>[2]> = {}) =>
  editVideoBlockReason(p, T(id), { install: READY, ...s })

describe('editVideoBlockReason', () => {
  it('lets a task with its clip and its words through', () => {
    expect(why(clip, 'weather')).toBeNull()
    expect(why(clip, 'upscale')).toBeNull()
  })

  it('asks for the clip first, and says when it is gone', () => {
    expect(why({ ...clip, editSource: undefined }, 'weather')).toBe('Pick the clip to edit first.')
    expect(why({ ...clip, editSourceFrames: undefined }, 'weather', { clipError: 'gone' })).toBe('This clip is gone from the Gallery. Pick another step or another clip.')
  })

  it('a long clip offers only Cut, and Cut wants its part', () => {
    const long = { ...clip, editSourceFrames: 1008 }
    expect(why(long, 'weather')).toBe('This clip is 42.0 s. Cut a part of up to 15 seconds first.')
    expect(why(long, 'upscale')).toBe('This clip is 42.0 s. Cut a part of up to 15 seconds first.')
    expect(why(long, 'cut')).toBe('Drag the two handles under the clip to the part you want to keep.')
    expect(why(long, 'cut', { cutFrames: 226 })).toBeNull()
  })

  it('an H3 task needs its LoRA; a tool does not', () => {
    const none = { ...READY, editReady: { vfx: false, style: false, head: false, person: false, ffp: false, viggle: false } }
    expect(why(clip, 'weather', { install: none })).toMatch(/^Install the "Change something" Edit LoRA/)
    expect(why(clip, 'upscale', { install: none })).toBeNull()
  })

  // Review #2: a tool keeps the form's last LoRA kind; left on Swap head it asked every tool for a face picture.
  it('a tool is never asked for a face picture, whatever task came before it', () => {
    const afterHead = { ...clip, editKind: 'head', prompt: '' } as VideoGenerationParams
    for (const id of ['upscale', 'smoother'] as const) expect(why({ ...afterHead, editVideoTask: id }, id)).toBeNull()
    expect(why({ ...afterHead, editVideoTask: 'cut' }, 'cut', { cutFrames: 56 })).toBeNull()
    // Swap face is not asked for a face picture either; it waits for its own faces.
    expect(why({ ...afterHead, editVideoTask: 'swap-face' }, 'swap-face')).toBe('Find the faces in this clip and pick who replaces whom')
  })

  // Review #3: only a missing file is "gone"; anything else says what happened and can be tried again.
  it('tells a clip that is gone from one that could not be read', () => {
    const unread = { ...clip, editSourceFrames: undefined }
    expect(why(unread, 'weather', { clipError: 'gone' })).toBe('This clip is gone from the Gallery. Pick another step or another clip.')
    expect(why(unread, 'weather', { clipError: 'ComfyUI is not answering' })).toBe('Could not read this clip: ComfyUI is not answering')
  })

  // Review 2026-12-06 #1: the builder swaps only a checked picture, so Generate waits for the check to answer.
  it("Swap person waits for its picture's face check, then goes with or without a face", () => {
    const person = { ...clip, editVideoTask: 'swap-person', editKind: 'person', editPictures: ['me.png'], editPictureRoles: ['character'] } as VideoGenerationParams
    expect(why(person, 'swap-person')).toBe('Checking the picture for a face…')
    expect(why({ ...person, editFaceChecked: 'old.png' }, 'swap-person')).toBe('Checking the picture for a face…')
    expect(why({ ...person, editFaceChecked: 'me.png' }, 'swap-person')).toBeNull()
    expect(why({ ...person, editFaceChecked: faceCheckedNone('me.png') }, 'swap-person')).toBeNull()
  })

  // B-30: a render sent meanwhile went without the descriptions.
  describe('Describe pictures', () => {
    const pics = { ...clip, editVideoTask: 'change', prompt: 'she wears the coat', editDescribeWith: 'builtin', editPictures: ['me.png', undefined, 'coat.png'], editPictureRoles: ['character', undefined, 'outfit'] } as VideoGenerationParams
    const wait = 'Describing the pictures…'
    it('Generate waits until every picture has its answer', () => {
      expect(why(pics, 'change')).toBe(wait)
      expect(why({ ...pics, editPictureNotes: ['a woman'] }, 'change')).toBe(wait)
      expect(why({ ...pics, editPictureNotes: ['a woman', undefined, 'a coat'] }, 'change')).toBeNull()
      // A failed description is an empty one: the render goes.
      expect(why({ ...pics, editPictureNotes: ['', undefined, 'a coat'] }, 'change')).toBeNull()
    })
    it('waits only where pictures are described', () => {
      expect(why({ ...pics, editDescribeWith: undefined }, 'change')).toBeNull()
      expect(why({ ...pics, editPictures: undefined }, 'change')).toBeNull()
      expect(why({ ...pics, editVideoTask: 'outfit' }, 'outfit')).toBeNull()
      expect(why({ ...pics, editVideoTask: 'upscale' }, 'upscale')).toBeNull()
    })
    it('Swap head waits for its one face, unless the face is typed', () => {
      const head = { ...pics, editVideoTask: 'swap-head', editKind: 'head', prompt: '' } as VideoGenerationParams
      expect(why(head, 'swap-head')).toBe(wait)
      expect(why({ ...head, editPictureNotes: ['woman, fifties'] }, 'swap-head')).toBeNull()
      expect(why({ ...head, prompt: 'woman, fifties' }, 'swap-head')).toBeNull()
    })
  })

  // B-48: the small PRISM file was asked for on a PC that has the full one.
  it('a PRISM render waits until its file is known; a tool does not', () => {
    expect(why(clip, 'weather', { prismPending: true })).toBe('Still checking which PRISM file you have…')
    expect(why(clip, 'upscale', { prismPending: true })).toBeNull()
  })

  it('says what the task still needs, and why a version does not offer it', () => {
    expect(why({ ...clip, prompt: '' }, 'weather')).toBe('Say what to change first.')
    expect(why({ ...clip, editSourceFps: 30 }, 'smoother')).toBe('Needs a 24 fps clip. Cut makes one.')
    const greyed = { ...T('weather'), offers: { ...T('weather').offers, prism: 'PRISM changed the whole place in our tests' as const } }
    expect(editVideoBlockReason(clip, greyed, { install: READY })).toBe('PRISM changed the whole place in our tests')
  })

  describe('a marked area', () => {
    const area = { ...clip, editWhere: 'area', prompt: 'Make her hoodie red.' } as VideoGenerationParams
    const mark = { marked: true, fresh: true, following: false, lostEverywhere: false, followed: true, open: false }
    it('asks for the mark, its follow and a fresh follow, in that order', () => {
      expect(why(area, 'change', { mark: { ...mark, following: true } })).toBe('Following the mark…')
      expect(why(area, 'change', { mark: { ...mark, marked: false } })).toBe('Mark an area on the clip first')
      // Review 2026-11-29 #1: an open frame's strokes are not in the follow yet.
      expect(why(area, 'change', { mark: { ...mark, open: true } })).toBe('Press Done on the frame you are marking first')
      expect(why(area, 'change', { mark: { ...mark, open: true, marked: false } })).toBe('Mark an area on the clip first')
      expect(why(area, 'change', { mark: { ...mark, followed: false, fresh: false } })).toBe('Press Follow it to follow the mark through the clip')
      expect(why(area, 'change', { mark: { ...mark, fresh: false } })).toBe('The mark changed: press Follow it')
      expect(why(area, 'change', { mark: { ...mark, lostEverywhere: true } })).toBe('The mark is lost on every frame: mark it again or turn Follow it off')
      expect(why(area, 'change', { mark })).toBeNull()
    })
    it('refuses Loosely and an edited first frame with a mark', () => {
      expect(why({ ...area, editFollow: 'loose' }, 'change', { mark })).toBe('Not with a marked area')
      expect(why({ ...area, editFirstFrame: 'f.png' }, 'change', { mark })).toBe('Not with a marked area')
    })
    it('a whole-clip task ignores Marked area', () => {
      expect(why({ ...area, prompt: 'night, heavy rain' }, 'weather', { mark: { ...mark, marked: false } })).toBeNull()
    })
  })

  // Spec 2026-11-30 part 3: Viggle takes 3.75–14.4 s, a 24 GB card and its own file; Standard is not bound by any of it.
  describe('Follow an edited frame', () => {
    const ff = { ...clip, editVideoTask: 'follow-frame', editFirstFrame: 'f.png', prompt: 'a red leather jacket' } as VideoGenerationParams
    const viggle = { ...ff, editEngine: 'viggle' } as VideoGenerationParams
    it('needs the first-frame file only on Standard, and only the Viggle file on Viggle', () => {
      const noVfx = { ...READY, editReady: { ...READY.editReady, vfx: false } }
      expect(why(ff, 'follow-frame', { install: noVfx })).toBeNull()
      expect(why(ff, 'follow-frame', { install: { ...READY, editReady: { ...READY.editReady, ffp: false } } }))
        .toBe('Needs the first-frame file: download it under What to do.')
      expect(why(viggle, 'follow-frame', { install: { ...READY, editReady: { ...READY.editReady, ffp: false } } })).toBeNull()
      expect(why(viggle, 'follow-frame', { install: { ...READY, editReady: { ...READY.editReady, viggle: false } } }))
        .toBe('Needs the Viggle file: download it under Engine.')
    })
    it('editVideoBlockReason stops Viggle on a clip it cannot take', () => {
      expect(why(viggle, 'follow-frame')).toBeNull()
      expect(why({ ...viggle, editSourceFrames: 362 }, 'follow-frame')).toBe('Up to 14 s with Viggle; Standard takes longer clips')
      expect(why({ ...viggle, editSourceFrames: 80 }, 'follow-frame')).toBe('Viggle needs at least 3.75 s')
      expect(why(viggle, 'follow-frame', { vramGb: 16 })).toBe('Needs a 24 GB card for now')
      expect(why({ ...ff, editSourceFrames: 362 }, 'follow-frame', { vramGb: 16 })).toBeNull()
    })
  })

  it('Swap face waits for a face with a replacement, found on THIS clip', () => {
    const say = 'Find the faces in this clip and pick who replaces whom'
    const p = { ...READY_EDIT, editVideoTask: 'swap-face', editSourceFrames: 24 * 300 } as VideoGenerationParams
    expect(editVideoBlockReason(p, T('swap-face'), S)).toBe(say)
    expect(editVideoBlockReason({ ...p, editSwapFaces: { clip: 'other.mp4', faces: [{ reference: 'r.png', faceModel: 'a' }] } }, T('swap-face'), S)).toBe(say)
    expect(editVideoBlockReason({ ...p, editSwapFaces: { clip: p.editSource!, faces: [{ reference: 'r.png' }] } }, T('swap-face'), S)).toBe(say)
    expect(editVideoBlockReason({ ...p, editSwapFaces: { clip: p.editSource!, faces: [{ reference: 'r.png', faceModel: 'a' }] } }, T('swap-face'), S)).toBeNull()
  })
})
