import { describe, it, expect } from 'vitest'
import { onFilmMessage, onFilmPreview, filmProgress, filmPreview } from './progress'

describe('film progress', () => {
  it('keeps step progress per prompt', () => {
    onFilmMessage({ type: 'progress', data: { prompt_id: 'p1', value: 3, max: 8 } })
    expect(filmProgress('p1')).toEqual({ value: 3, max: 8 })
    expect(filmProgress('other')).toBeUndefined()
  })

  it('keeps the latest preview of the running prompt and drops it when the prompt ends', () => {
    onFilmMessage({ type: 'executing', data: { prompt_id: 'p2', node: '12' } })
    const a = new Blob(['a'], { type: 'image/jpeg' })
    const b = new Blob(['b'], { type: 'image/jpeg' })
    onFilmPreview(a)
    onFilmPreview(b)
    expect(filmPreview('p2')).toBe(b)
    onFilmMessage({ type: 'executing', data: { prompt_id: 'p2', node: null } })
    expect(filmPreview('p2')).toBeUndefined()
    expect(filmProgress('p2')).toBeUndefined()
  })

  it('ignores a preview when no film prompt is running', () => {
    onFilmPreview(new Blob(['c']))
    expect(filmPreview('p2')).toBeUndefined()
  })
})
