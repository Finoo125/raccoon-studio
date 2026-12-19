import { describe, expect, it } from 'vitest'
import { checkPrefill, MAX_PREFILLS, PREFILL_MS, putPrefill, studioPrefill, takePrefill, type FilmVideoPrefill } from './prefills'

const VOICE = '0f8b2c1e-3a4d-4e5f-8a9b-0c1d2e3f4a5b'
const full: FilmVideoPrefill = {
  prompt: 'He walks into the café', durationSeconds: 8, orientation: 'landscape',
  references: [{ file: 'film/a.png', role: 'character' }, { file: 'film/b.png', role: 'location' }],
  start: { file: 'film/start.png', width: 1280, height: 720 },
}

describe('checkPrefill', () => {
  it('takes the whole shape', () => {
    expect(checkPrefill(full)).toEqual(full)
    const end = { file: 'film/end.png', width: 1280, height: 720 }
    expect(checkPrefill({ ...full, end })).toEqual({ ...full, end })
    expect(checkPrefill({ ...full, references: [], start: undefined, end })).toEqual({ ...full, references: [], start: undefined, end })
    expect(checkPrefill({ ...full, start: undefined, continueFrom: 'video/x.mp4', end })).toHaveProperty('end', end)
    expect(checkPrefill({ ...full, start: undefined, continueFrom: 'video/H3/2026-12-02/take one.mp4' })).toEqual({ ...full, start: undefined, continueFrom: 'video/H3/2026-12-02/take one.mp4' })
  })

  it('refuses what a video form must not get', () => {
    expect(checkPrefill({ ...full, seed: 5 })).toEqual({ error: 'Unknown field: seed' })
    expect(checkPrefill({ ...full, references: Array.from({ length: 7 }, (_, i) => ({ file: `film/r${i}.png`, role: 'prop' })) })).toHaveProperty('error')
    expect(checkPrefill({ ...full, references: [{ file: 'film/a.png', role: 'style' }] })).toHaveProperty('error')
    for (const durationSeconds of [4, 16, 7.5]) expect(checkPrefill({ ...full, durationSeconds })).toHaveProperty('error')
    expect(checkPrefill({ ...full, orientation: 'wide' })).toHaveProperty('error')
    expect(checkPrefill({ ...full, references: [{ file: '../a.png', role: 'prop' }] })).toHaveProperty('error')
    expect(checkPrefill({ ...full, start: { file: 'C:/x.png', width: 1, height: 1 } })).toHaveProperty('error')
    for (const continueFrom of ['video/../x.mp4', '/video/x.mp4', 'video/x.png', 'video\\x.mp4'])
      expect(checkPrefill({ ...full, start: undefined, continueFrom })).toHaveProperty('error')
    expect(checkPrefill({ ...full, continueFrom: 'video/x.mp4' })).toEqual({ error: 'A video starts from a picture or continues a clip, not both' })
    expect(checkPrefill({ ...full, end: { file: 'film/../y.png', width: 0, height: 1 } })).toEqual({ error: 'Invalid end picture' })
    expect(checkPrefill(null)).toHaveProperty('error')
  })

  it('takes a voice id; with it at most 5 references (voices round)', () => {
    expect(checkPrefill({ ...full, voice: VOICE })).toEqual({ ...full, voice: VOICE })
    for (const voice of ['x', 5, '../a']) expect(checkPrefill({ ...full, voice })).toEqual({ error: 'Invalid voice' })
    const six = Array.from({ length: 6 }, (_, i) => ({ file: `film/r${i}.png`, role: 'prop' }))
    expect(checkPrefill({ ...full, references: six })).not.toHaveProperty('error')
    expect(checkPrefill({ ...full, references: six, voice: VOICE })).toHaveProperty('error')
    expect(checkPrefill({ ...full, voiceSample: 'voices/x.wav' })).toEqual({ error: 'Unknown field: voiceSample' })
  })
})

describe('studioPrefill', () => {
  it('fills H3 reference mode with the references and the start keyframe', () => {
    expect(studioPrefill(full)).toEqual({
      params: {
        videoModel: 'minimax-h3', mode: 'ref2v', seed: -1, prompt: full.prompt, durationSeconds: 8, orientation: 'landscape',
        refImages: ['film/a.png', 'film/b.png'], refImageRoles: ['character', 'location'],
        refVideos: [], refAudios: [], refAudioRoles: [],
        keyframes: { start: { image: 'film/start.png', width: 1280, height: 720 } }, continueFrom: undefined,
      },
    })
  })

  it('starts from the picture alone (i2v) without references', () => {
    const p = studioPrefill({ ...full, references: [] }).params
    expect(p).toMatchObject({ mode: 'i2v', inputImage: 'film/start.png', inputImageWidth: 1280, inputImageHeight: 720, refImages: [] })
    expect(p.keyframes).toBeUndefined()
  })

  it('gives the start picture its preview and, when readable, its base64 (the form shows it, the writer sees it)', () => {
    const p = studioPrefill({ ...full, references: [] }, (f) => (f === 'film/start.png' ? 'QUJD' : null))
    expect(p.videoSeed).toEqual({ filename: 'film/start.png', b64: 'QUJD', previewUrl: '/api/comfyui/view?filename=start.png&subfolder=film&type=input' })
    expect(studioPrefill({ ...full, references: [] }).videoSeed?.b64).toBe('')
    expect(studioPrefill(full).videoSeed).toBeUndefined()
  })

  it('ends on a picture in reference mode, references or not (story-map joins)', () => {
    const end = { file: 'film/end.png', width: 1280, height: 720 }
    const kf = (x: typeof end) => ({ image: x.file, width: x.width, height: x.height })
    const both = studioPrefill({ ...full, references: [], end }, () => 'QUJD')
    expect(both.params).toMatchObject({ mode: 'ref2v', refImages: [], keyframes: { start: kf(full.start!), end: kf(end) } })
    expect(both.params.inputImage).toBeUndefined()
    expect(both.videoSeed).toBeUndefined()
    const cont = studioPrefill({ ...full, references: [], start: undefined, continueFrom: 'video/H3/x.mp4', end }).params
    expect(cont).toMatchObject({ mode: 'ref2v', continueFrom: 'video/H3/x.mp4', keyframes: { end: kf(end) } })
    expect(cont.keyframes?.start).toBeUndefined()
    expect(studioPrefill({ ...full, end }).params.keyframes).toEqual({ start: kf(full.start!), end: kf(end) })
  })

  it('takes a middle picture as the middle keyframe, in reference mode (Film Studio AI frames)', () => {
    const middle = { file: 'film/mid.png', width: 1280, height: 720 }
    const end = { file: 'film/end.png', width: 1280, height: 720 }
    const kf = (x: typeof end) => ({ image: x.file, width: x.width, height: x.height })
    expect(checkPrefill({ ...full, middle, end })).toEqual({ ...full, middle, end })
    expect(checkPrefill({ ...full, middle: { file: 'film/../m.png', width: 1, height: 1 } })).toEqual({ error: 'Invalid middle picture' })
    const p = studioPrefill({ ...full, references: [], middle, end }).params
    expect(p).toMatchObject({ mode: 'ref2v', keyframes: { start: kf(full.start!), middle: kf(middle), end: kf(end) } })
    expect(studioPrefill({ ...full, references: [], middle }).params).toMatchObject({ mode: 'ref2v', keyframes: { start: kf(full.start!), middle: kf(middle) } })
  })

  it('sends a voice as H3 voice reference, in reference mode (voices round)', () => {
    const p = studioPrefill({ ...full, references: [], voice: VOICE, voiceSample: 'voices/v-h3.wav' }).params
    expect(p).toMatchObject({ mode: 'ref2v', refAudios: ['voices/v-h3.wav'], refAudioRoles: [{ kind: 'voice' }], keyframes: { start: { image: 'film/start.png' } } })
    expect(studioPrefill({ ...full, voice: VOICE }).params.refAudios).toEqual([])
  })

  it('continues a clip as Raccoon\'s own Continue does: no keyframes', () => {
    const p = studioPrefill({ ...full, start: undefined, continueFrom: 'video/H3/x.mp4' }).params
    expect(p).toMatchObject({ mode: 'ref2v', continueFrom: 'video/H3/x.mp4', keyframes: undefined })
    expect(studioPrefill({ ...full, references: [], start: undefined, continueFrom: 'video/H3/x.mp4' }).params.mode).toBe('t2v')
  })
})

describe('the prefill store', () => {
  it('keeps a prefill for a while under a short id', () => {
    const id = putPrefill(full, 1000)
    expect(id).toMatch(/^[0-9a-f]{32}$/)
    expect(takePrefill(id, 2000)).toEqual(full)
    expect(takePrefill('0'.repeat(32), 2000)).toBeNull()
    expect(takePrefill(id, 1000 + PREFILL_MS + 1)).toBeNull()
  })

  it('holds at most MAX_PREFILLS, dropping the oldest', () => {
    const now = 5_000_000
    const ids = Array.from({ length: MAX_PREFILLS + 3 }, () => putPrefill(full, now))
    expect(ids.slice(0, 3).map((id) => takePrefill(id, now))).toEqual([null, null, null])
    expect(ids.slice(3).every((id) => takePrefill(id, now) !== null)).toBe(true)
  })
})
