import { describe, it, expect } from 'vitest'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { EDIT_ARRIVAL_RESET, clipPlayUrl, clipThumbUrl, withEditEngine, withVideoEditTask } from './edit-source'
import { usesViggle } from '@/lib/workflows/video-edit-tasks'
import { videoEditTaskOf } from '@/lib/workflows/video-edit-tasks'

const p = { mode: 'edit', prompt: '' } as VideoGenerationParams

describe('withVideoEditTask', () => {
  // Part 3 (spec 2026-11-30): Swap person's words are a person's description and New sound's are sounds, so they
  // never carry into another task or arrive from one (found in the browser check: a description became the Sounds).
  it('no words go from one task into another', () => {
    const words = { ...p, prompt: 'make her jacket red', editVideoTask: 'change' } as VideoGenerationParams
    expect(withVideoEditTask(words, 'new-sound').prompt).toBe('')
    // Under Loosely the grid reads Change something, but a person description is still not an instruction (Plan 1 review).
    expect(withVideoEditTask({ ...words, editFollow: 'loose', editVideoTask: 'swap-person', prompt: 'a tall man' } as typeof words, 'change').prompt).toBe('')
    expect(withVideoEditTask(words, 'swap-person').prompt).toBe('')
    expect(withVideoEditTask({ ...words, editVideoTask: 'swap-person', prompt: 'woman, long hair' }, 'new-sound').prompt).toBe('')
    expect(withVideoEditTask({ ...words, editVideoTask: 'new-sound', prompt: 'rain' }, 'change').prompt).toBe('')
    expect(withVideoEditTask(words, 'weather').prompt).toBe('')
    expect(withVideoEditTask({ ...words, editVideoTask: 'new-sound', prompt: 'rain' }, 'new-sound').prompt).toBe('rain')
  })
  // B-28: Outfit showed Remove's "the man walking in the background" and rendered with it.
  it('each task keeps its own words for when it is picked again', () => {
    let f = { ...p, prompt: 'the man in the background', editVideoTask: 'remove' } as VideoGenerationParams
    f = withVideoEditTask(f, 'outfit')
    expect(f.prompt).toBe('')
    f = withVideoEditTask({ ...f, prompt: 'a black leather jacket' }, 'cut')
    expect(f.prompt).toBe('')
    f = withVideoEditTask(f, 'remove')
    expect(f.prompt).toBe('the man in the background')
    f = withVideoEditTask({ ...f, prompt: '' }, 'outfit')
    expect(f.prompt).toBe('a black leather jacket')
    expect(withVideoEditTask(f, 'remove').prompt).toBe('') // emptied by the user: it stays empty
  })
  it('a job from before tasks keeps its words when the task it reads as is picked', () => {
    const old = { ...p, editVideoTask: 'change', editKind: 'vfx', editFirstFrame: 'f.png', prompt: 'a red jacket' } as VideoGenerationParams
    expect(withVideoEditTask(old, 'follow-frame').prompt).toBe('a red jacket')
    expect(withVideoEditTask({ ...p, editKind: 'style', prompt: 'anime' }, 'restyle').prompt).toBe('anime')
  })
  it('names the task and the LoRA it renders with; a tool leaves the LoRA alone', () => {
    expect(withVideoEditTask({ ...p, editKind: 'head' }, 'weather')).toMatchObject({ editVideoTask: 'weather', editKind: 'vfx' })
    expect(withVideoEditTask(p, 'restyle')).toMatchObject({ editVideoTask: 'restyle', editKind: 'style' })
    expect(withVideoEditTask({ ...p, editKind: 'style' }, 'upscale')).toMatchObject({ editVideoTask: 'upscale', editKind: 'style' })
  })
  // Loosely reads every task but New sound as Change something, so under it a tool's pick did nothing — and the Face
  // swap box (spec 2026-12-02) is the only way into Swap face. A tool never reads Follow: picking one drops it.
  it('a tool picked under Loosely is that tool', () => {
    const loose = { ...p, editFollow: 'loose' } as VideoGenerationParams
    for (const tool of ['swap-face', 'cut', 'upscale', 'smoother'] as const) {
      expect(videoEditTaskOf(withVideoEditTask(loose, tool)), tool).toBe(tool)
    }
    expect(videoEditTaskOf(withVideoEditTask(loose, 'weather'))).toBe('change')
  })

  it("empties the task's picture slot when it held a picture for something else", () => {
    const person = {
      ...p, editPictures: ['me.png', 'room.png'], editPictureRoles: ['character', 'location'],
      editPictureNotes: ['a woman', 'a room'], editFaceChecked: 'me.png',
    } as VideoGenerationParams
    const next = withVideoEditTask(person, 'outfit')
    expect(next.editPictures).toEqual([undefined, 'room.png'])
    expect(next.editPictureRoles).toEqual(['outfit', 'location'])
    expect(next.editPictureNotes).toEqual([undefined, 'a room'])
    expect(next.editFaceChecked).toBeUndefined()
  })

  it('keeps a picture that already is what the task takes, and gives an empty slot the role', () => {
    const outfit = { ...p, editVideoTask: 'outfit', editPictures: ['o.png'], editPictureRoles: ['outfit'] } as VideoGenerationParams
    expect(withVideoEditTask(outfit, 'outfit').editPictures).toEqual(['o.png'])
    expect(withVideoEditTask(p, 'new-background').editPictureRoles).toEqual(['location'])
  })

  it('a task without a picture leaves the pictures alone', () => {
    const person = { ...p, editPictures: ['me.png'], editPictureRoles: ['character'] } as VideoGenerationParams
    expect(withVideoEditTask(person, 'weather')).toMatchObject({ editPictures: ['me.png'], editPictureRoles: ['character'] })
  })

  it('descriptions made for a head swap are made again when the task stops being one', () => {
    const head = { ...p, editVideoTask: 'swap-head', editKind: 'head', editPictures: ['f.png'], editPictureRoles: ['character'], editPictureNotes: ['woman, fifties'] } as VideoGenerationParams
    expect(withVideoEditTask(head, 'change').editPictureNotes).toBeUndefined()
    expect(withVideoEditTask(head, 'swap-head').editPictureNotes).toEqual(['woman, fifties'])
  })
  // A first frame makes Change something read as Follow an edited frame (videoEditTaskOf): picking Change something
  // (or any task without a first frame) must leave it, or the grid would light the other task again.
  it('leaving Follow an edited frame drops the first frame; staying keeps it', () => {
    const ff = { ...p, editVideoTask: 'follow-frame', editKind: 'vfx', editFirstFrame: 'f.png', prompt: 'a red jacket' } as VideoGenerationParams
    expect(withVideoEditTask(ff, 'change').editFirstFrame).toBeUndefined()
    expect(videoEditTaskOf(withVideoEditTask(ff, 'change'))).toBe('change')
    expect(withVideoEditTask(ff, 'follow-frame').editFirstFrame).toBe('f.png')
    // Its words wait for it.
    expect(withVideoEditTask(withVideoEditTask(ff, 'change'), 'follow-frame').prompt).toBe('a red jacket')
  })
})

describe('clipPlayUrl', () => {
  // Played from disk by the app, never through ComfyUI's /view (see serveVideoFile).
  it('addresses a gallery clip and an uploaded one by where they live', () => {
    expect(clipPlayUrl('video/MinimaxH3/2026-11-28/a b.mp4 [output]'))
      .toBe('/api/video/file?filename=a+b.mp4&subfolder=video%2FMinimaxH3%2F2026-11-28&type=output')
    expect(clipPlayUrl('phone.mp4')).toBe('/api/video/file?filename=phone.mp4&subfolder=&type=input')
  })
  it('refuses a path that climbs out', () => expect(() => clipPlayUrl('../x.mp4 [output]')).toThrow())
})

// Review 2026-11-28 #14: a History of 50 steps as 50 <video> elements can use up the browser's six connections
// per host. A gallery clip has a JPEG thumbnail already (the Gallery's own route, addressed by its id).
describe('clipThumbUrl', () => {
  it('is the Gallery thumbnail of a clip in the output folder, by the id the Gallery uses', () => {
    const id = Buffer.from('video/MinimaxH3/2026-11-28/a ä.mp4', 'utf8').toString('base64url')
    expect(clipThumbUrl('video/MinimaxH3/2026-11-28/a ä.mp4 [output]')).toBe(`/api/gallery/thumb?id=${id}`)
  })
  it('has none for an upload (ComfyUI\'s input folder has no thumbnails)', () => expect(clipThumbUrl('phone.mp4')).toBeNull())
})

describe('Follow an edited frame: Regenerate and the Engine (Plan 2 re-review)', () => {
  it("an arriving job's engine and colour match are its own, never the form's (unset on the job = the defaults)", () => {
    const form = { ...p, editEngine: 'viggle', editMatchColour: false } as VideoGenerationParams
    const job = { mode: 'edit', editVideoTask: 'follow-frame', prompt: 'red jacket' } as Partial<VideoGenerationParams>
    const arrived = { ...form, ...EDIT_ARRIVAL_RESET, ...job }
    expect(arrived.editEngine).toBeUndefined()
    expect(arrived.editMatchColour).toBeUndefined()
  })

  it('an old Change something + first frame job renders Standard until Viggle is picked; picking it makes the job Follow an edited frame', () => {
    const old = { ...p, editVideoTask: 'change', editFirstFrame: 'f.png', editEngine: 'viggle' } as VideoGenerationParams
    expect(usesViggle(old)).toBe(false)
    const picked = withEditEngine(old, 'viggle')
    expect(picked.editVideoTask).toBe('follow-frame')
    expect(usesViggle(picked)).toBe(true)
    expect(usesViggle({ ...picked, editFollow: 'loose' })).toBe(false)
    expect(usesViggle(withEditEngine(old, 'standard'))).toBe(false)
  })
})
