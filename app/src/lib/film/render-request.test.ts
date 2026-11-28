import { describe, it, expect } from 'vitest'
import { filmRenderParams, filmFinishRequest, FILM_PATH } from './render-request'

const T2V = { mode: 't2v', prompt: 'a', seed: 7, durationSeconds: 5 }
const err = (body: unknown) => {
  const r = filmRenderParams(body)
  return 'error' in r ? r.error : null
}
const params = (body: unknown) => {
  const r = filmRenderParams(body)
  if ('error' in r) throw new Error(r.error)
  return r.params
}

describe('filmRenderParams', () => {
  it('accepts a minimal t2v', () => {
    const p = params(T2V)
    expect(p.seed).toBe(7)
    expect(p.filmGrain).toBe(false)
    expect(p.rife).toBe(false)
    expect(p.upscale).toBe(false)
    expect(p.sharpen).toBe(false)
    expect(p.videoModel).toBe('minimax-h3')
    expect(p.mode).toBe('t2v')
    expect(p.durationSeconds).toBe(5)
  })

  it('maps roles and nulls', () => {
    const p = params({ ...T2V, mode: 'ref2v', refImages: ['film/a.png', 'film/b.png'], refImageRoles: ['character', null] })
    expect(p.refImages).toEqual(['film/a.png', 'film/b.png'])
    expect(p.refImageRoles).toEqual(['character', undefined])
  })

  it('annotates the edit source', () => {
    const p = params({ mode: 'edit', prompt: 'make it rain', seed: 1, editSource: 'film/uploads/c.mp4' })
    expect(p.editSource).toBe('film/uploads/c.mp4 [output]')
  })

  it('takes Continue, keyframes and pictures', () => {
    const p = params({
      ...T2V, mode: 'i2v', inputImage: 'film/s.png', inputImageWidth: 720, inputImageHeight: 1280,
      endImage: 'film/e.png', continueFrom: 'film/uploads/prev.mp4',
      keyframes: { middle: { image: 'film/k.png', width: 10, height: 10 } },
      vramMode: 'high', turbo: 'fast', h3Checkpoint: 'prism', orientation: 'portrait',
    })
    expect(p.continueFrom).toBe('film/uploads/prev.mp4')
    expect(p.keyframes).toEqual({ middle: { image: 'film/k.png', width: 10, height: 10 } })
    expect(p.turbo).toBe('fast')
  })

  it.each([
    ['an unknown field', { ...T2V, lora1: 'x.safetensors' }, /Unknown field: lora1/],
    ['an empty prompt', { ...T2V, prompt: '' }, /prompt/],
    ['a negative seed', { ...T2V, seed: -1 }, /seed/],
    ['a fractional seed', { ...T2V, seed: 1.5 }, /seed/],
    ['too short', { ...T2V, durationSeconds: 4 }, /durationSeconds/],
    ['too long', { ...T2V, durationSeconds: 16 }, /durationSeconds/],
    ['no duration', { mode: 't2v', prompt: 'a', seed: 1 }, /durationSeconds/],
    ['a parent path', { ...T2V, inputImage: '../x.png' }, /inputImage/],
    ['a drive path', { ...T2V, inputImage: 'C:/x.png' }, /inputImage/],
    ['a backslash', { ...T2V, inputImage: 'film\\x.png' }, /inputImage/],
    ['outside film/', { ...T2V, inputImage: 'other/x.png' }, /inputImage/],
    ['a dot segment', { ...T2V, inputImage: 'film/../x.png' }, /inputImage/],
    ['roles of another length', { ...T2V, refImages: ['film/a.png'], refImageRoles: ['character', 'face'] }, /refImageRoles/],
    ['an unknown role', { ...T2V, refImages: ['film/a.png'], refImageRoles: ['boss'] }, /refImageRoles/],
    ['seven pictures', { ...T2V, refImages: Array.from({ length: 7 }, (_, i) => `film/${i}.png`) }, /refImages/],
    ['an edit source on t2v', { ...T2V, editSource: 'film/uploads/c.mp4' }, /editSource/],
    ['an edit with no source', { mode: 'edit', prompt: 'x', seed: 1 }, /editSource/],
    ['a probed field', { mode: 'edit', prompt: 'x', seed: 1, editSource: 'film/uploads/c.mp4', editSourceFrames: 100 }, /Unknown field: editSourceFrames/],
    ['a bad mode', { ...T2V, mode: 'director' }, /mode/],
    ['a bad keyframe slot', { ...T2V, keyframes: { first: { image: 'film/k.png' } } }, /keyframes/],
    ['a bad width', { ...T2V, inputImageWidth: 0 }, /inputImageWidth/],
    ['an array body', [], /object/],
    ['a null body', null, /object/],
  ])('refuses %s', (_name, body, expected) => {
    expect(err(body)).toMatch(expected)
  })
})

describe('filmFinishRequest', () => {
  it('defaults to all passes', () => {
    expect(filmFinishRequest({ clip: 'film/uploads/c.mp4' })).toEqual({
      clip: 'film/uploads/c.mp4', post: { rife: true, upscale: true, sharpen: true, filmGrain: true },
    })
  })
  it('keeps a pass the caller turned off', () => {
    const r = filmFinishRequest({ clip: 'film/j/c.mp4', rife: false })
    expect('post' in r && r.post.rife).toBe(false)
  })
  it('refuses a clip outside film/ and unknown fields', () => {
    expect(filmFinishRequest({ clip: 'x.mp4' })).toHaveProperty('error')
    expect(filmFinishRequest({ clip: 'film/c.mp4', grain: true })).toHaveProperty('error')
    expect(filmFinishRequest({ clip: 'film/c.mp4', rife: 'yes' })).toHaveProperty('error')
  })
})

describe('FILM_PATH', () => {
  it('takes a rendered take name', () => {
    expect(FILM_PATH.test('film/0b6c2c1e-1111-4222-8333-944455556666/153012-MinimaxH3_00001_.mp4')).toBe(true)
  })
})
