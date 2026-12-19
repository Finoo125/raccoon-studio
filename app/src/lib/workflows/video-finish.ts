import type { ComfyUIPrompt } from '@/types/comfyui'
import { appendVideoPost, H3_SAVE_ENCODING, type VideoPostParams } from './minimax-h3'
import { videoFile, type VideoSource } from './video-face-swap'

/** Edit Video's Upscale and Smoother motion land in the gallery's Edit Video tools folder, by day. */
export const EDIT_VIDEO_TOOL_PREFIX = 'video/EditVideo/%year%-%month%-%day%/%hour%%minute%%second%-'

/**
 * Finish a picked take: Raccoon's finishing chain (RIFE, RTX upscale, sharpen,
 * grain — whichever `post` turns on) over an existing clip's own frames, so the
 * performance that was picked is exactly what gets finished; nothing re-samples.
 * The face-swap job's shape without the swap. Audio and frame rate ride through
 * `GetVideoComponents`, and RIFE moves the container fps with it.
 * `prefix`: the Film API keeps `Finish_` (its jobs are moved into the film folder);
 * Edit Video's tools save into the gallery (`EDIT_VIDEO_TOOL_PREFIX`).
 * `chunk`: only this time slice of the clip (core "Video Slice", the same decoder), no sound (Video Editing joins the
 * chunks and lays the whole sound under them), and only the first `keep` frames of the result (RIFE's overlap dropped).
 */
export function buildVideoFinishPrompt(clip: VideoSource, post: VideoPostParams, prefix = 'Finish_', chunk?: { startSec: number; durationSec: number; keep: number | null }): ComfyUIPrompt {
  const wf: ComfyUIPrompt = {}
  wf['fin:load'] = { class_type: 'LoadVideo', inputs: { file: videoFile(clip) } }
  if (chunk) {
    wf['fin:slice'] = { class_type: 'Video Slice', inputs: { video: ['fin:load', 0], start_time: chunk.startSec, duration: chunk.durationSec, strict_duration: false } }
  }
  wf['fin:parts'] = { class_type: 'GetVideoComponents', inputs: { video: [chunk ? 'fin:slice' : 'fin:load', 0] } }
  wf['fin:video'] = {
    class_type: 'CreateVideo',
    inputs: chunk ? { images: ['fin:parts', 0], fps: ['fin:parts', 2] } : { images: ['fin:parts', 0], fps: ['fin:parts', 2], audio: ['fin:parts', 1] },
  }
  let n = 0
  appendVideoPost(wf, 'fin:video', post, () => `fin:post${n++}`)
  if (chunk?.keep) {
    wf['fin:keep'] = { class_type: 'ImageFromBatch', inputs: { image: wf['fin:video'].inputs.images, batch_index: 0, length: chunk.keep } }
    wf['fin:video'].inputs.images = ['fin:keep', 0]
  }
  wf['fin:save'] = {
    class_type: 'SaveVideo',
    inputs: { video: ['fin:video', 0], filename_prefix: prefix, ...H3_SAVE_ENCODING },
  }
  return wf
}
