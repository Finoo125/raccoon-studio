import { describe, it, expect } from 'vitest'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { SAVED_FORM_KEYS } from '@/lib/ui-mode'
import { VIDEO_FORM_KEYS, VIDEO_PAGE_PATH, claimsPrefill, pageParams, savedWords, videoPageOf } from './video-page'

describe('the two video pages', () => {
  it('an edit belongs to Edit Video, everything else to Generate Video', () => {
    expect(videoPageOf({ mode: 'edit' })).toBe('edit')
    for (const mode of ['t2v', 'i2v', 'ref2v', 'director'] as const) expect(videoPageOf({ mode })).toBe('video')
    expect(VIDEO_PAGE_PATH).toEqual({ video: '/generate-videos', edit: '/edit-video' })
  })

  it('each page claims only its own prefills', () => {
    expect(claimsPrefill('edit', { mode: 'edit' })).toBe(true)
    expect(claimsPrefill('video', { mode: 'edit' })).toBe(false)
    expect(claimsPrefill('edit', { prompt: 'x' })).toBe(false) // no mode = a Generate Video send
    expect(claimsPrefill('video', { prompt: 'x' })).toBe(true)
  })

  it('the Edit page is always H3 in Edit; Generate Video never opens in Edit', () => {
    const p = { mode: 't2v', videoModel: 'ltx23', prompt: '' } as VideoGenerationParams
    expect(pageParams('edit', p)).toMatchObject({ mode: 'edit', videoModel: 'minimax-h3' })
    expect(pageParams('video', { ...p, mode: 'edit' }).mode).toBe('t2v')
    expect(pageParams('video', { ...p, mode: 'ref2v' }).mode).toBe('ref2v')
  })

  // B-18: a 2.1.1 session saved in Edit made an unrelated clip out of its edit instruction.
  it('an edit instruction never becomes a text prompt on Generate Video', () => {
    const p = { mode: 'edit', videoModel: 'minimax-h3', prompt: 'make her jacket red' } as VideoGenerationParams
    expect(pageParams('video', p)).toMatchObject({ mode: 't2v', prompt: '' })
    expect(pageParams('video', { ...p, mode: 'i2v' }).prompt).toBe('make her jacket red')
    expect(pageParams('edit', p).prompt).toBe('make her jacket red')
  })

  it('Edit Video takes saved words only from a form that kept them per task (B-28)', () => {
    const old = { mode: 'edit', editVideoTask: 'remove', prompt: 'a black leather jacket' } as VideoGenerationParams
    expect(savedWords('edit', old)).toEqual({ prompt: '', editWords: {} })
    expect(savedWords('edit', { ...old, editWords: { outfit: 'x' } })).toEqual({})
    expect(savedWords('video', old)).toEqual({})
  })

  it('the form keys differ and both are cleared with the saved forms', () => {
    expect(VIDEO_FORM_KEYS.video).toBe('raccoon-studio:generate-videos-form:v2')
    expect(VIDEO_FORM_KEYS.edit).toBe('raccoon-studio:edit-video-form')
    expect(SAVED_FORM_KEYS).toContain(VIDEO_FORM_KEYS.edit)
    expect(SAVED_FORM_KEYS).toContain(VIDEO_FORM_KEYS.video)
  })
})
