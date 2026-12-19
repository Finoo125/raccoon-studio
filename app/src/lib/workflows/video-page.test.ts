import { describe, it, expect } from 'vitest'
import type { VideoGenerationParams } from '@/types/video-workflow'
import { SAVED_FORM_KEYS } from '@/lib/ui-mode'
import { VIDEO_FORM_KEYS, VIDEO_PAGE_PATH, claimsPrefill, pageParams, videoPageOf } from './video-page'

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

  it('the form keys differ and both are cleared with the saved forms', () => {
    expect(VIDEO_FORM_KEYS.video).toBe('raccoon-studio:generate-videos-form:v2')
    expect(VIDEO_FORM_KEYS.edit).toBe('raccoon-studio:edit-video-form')
    expect(SAVED_FORM_KEYS).toContain(VIDEO_FORM_KEYS.edit)
    expect(SAVED_FORM_KEYS).toContain(VIDEO_FORM_KEYS.video)
  })
})
