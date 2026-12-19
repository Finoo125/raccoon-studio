import type { VideoGenerationParams } from '@/types/video-workflow'

/**
 * Generate Video and Edit Video: one form, two pages (spec 2026-11-28). An edit
 * lives on Edit Video, every other mode on Generate Video; this is the one rule
 * for where a job, a prefill and a saved form belong.
 */
export type VideoPage = 'video' | 'edit'

export const VIDEO_PAGE_PATH: Record<VideoPage, '/generate-videos' | '/edit-video'> = { video: '/generate-videos', edit: '/edit-video' }

/** Each page saves its own form. */
export const VIDEO_FORM_KEYS: Record<VideoPage, string> = {
  video: 'raccoon-studio:generate-videos-form:v2',
  edit: 'raccoon-studio:edit-video-form',
}

export function videoPageOf(p: Pick<VideoGenerationParams, 'mode'>): VideoPage {
  return p.mode === 'edit' ? 'edit' : 'video'
}

/** A prefill belongs to one page: an edit to Edit Video, anything else (a send with no mode too) to Generate Video. */
export function claimsPrefill(page: VideoPage, incoming: Partial<VideoGenerationParams>): boolean {
  return (incoming.mode === 'edit') === (page === 'edit')
}

/**
 * What a restored or arriving form holds on this page: Edit Video is always H3 in Edit, Generate Video never is. An
 * edit's words are an instruction about a clip, so they never become a text prompt.
 */
export function pageParams(page: VideoPage, p: VideoGenerationParams): VideoGenerationParams {
  if (page === 'edit') return p.mode === 'edit' && p.videoModel === 'minimax-h3' ? p : { ...p, mode: 'edit', videoModel: 'minimax-h3' }
  return p.mode === 'edit' ? { ...p, mode: 't2v', prompt: '' } : p
}

/**
 * Over a saved form's own params: Edit Video keeps words per task since 2.2.1 (`editWords`). A form saved before that
 * has one set of words, maybe typed for another task, so its box opens empty.
 */
export function savedWords(page: VideoPage, saved: Partial<VideoGenerationParams>): Partial<VideoGenerationParams> {
  return page === 'edit' && !saved.editWords ? { prompt: '', editWords: {} } : {}
}
