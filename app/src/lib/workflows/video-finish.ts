import type { ComfyUIPrompt } from '@/types/comfyui'
import { appendVideoPost, H3_SAVE_ENCODING, type VideoPostParams } from './minimax-h3'
import { videoFile, type VideoSource } from './video-face-swap'

/**
 * Finish a picked take: Raccoon's finishing chain (RIFE, RTX upscale, sharpen,
 * grain — whichever `post` turns on) over an existing clip's own frames, so the
 * performance that was picked is exactly what gets finished; nothing re-samples.
 * The face-swap job's shape without the swap. Audio and frame rate ride through
 * `GetVideoComponents`, and RIFE moves the container fps with it.
 */
export function buildVideoFinishPrompt(clip: VideoSource, post: VideoPostParams): ComfyUIPrompt {
  const wf: ComfyUIPrompt = {}
  wf['fin:load'] = { class_type: 'LoadVideo', inputs: { file: videoFile(clip) } }
  wf['fin:parts'] = { class_type: 'GetVideoComponents', inputs: { video: ['fin:load', 0] } }
  wf['fin:video'] = {
    class_type: 'CreateVideo',
    inputs: { images: ['fin:parts', 0], fps: ['fin:parts', 2], audio: ['fin:parts', 1] },
  }
  let n = 0
  appendVideoPost(wf, 'fin:video', post, () => `fin:post${n++}`)
  wf['fin:save'] = {
    class_type: 'SaveVideo',
    inputs: { video: ['fin:video', 0], filename_prefix: 'Finish_', ...H3_SAVE_ENCODING },
  }
  return wf
}
