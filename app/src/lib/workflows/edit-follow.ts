import type { ComfyUIPrompt } from '@/types/comfyui'
import type { MarkKey } from '@/lib/video/edit-marks'

/**
 * Edit Video's Follow it (spec 2026-11-29-edit-video-mark-area-design.md): the clip at the size the edit renders,
 * the keys' masks, `RaccoonFollowMark`, and the mask clip saved twice outside the Gallery's folders: a lossless
 * grey FFV1 copy the render loads (`f:lossless`) and an MP4 the browser plays as the overlay (`f:overlay`).
 */
export function followGraph(o: {
  clip: string
  width: number
  height: number
  frames: number
  keys: MarkKey[]
  follow: boolean
  /** The SAM 3 checkpoint; only read with `follow`. */
  ckpt: string | null
  /** The saved files' name (a fresh id per follow). */
  name: string
}): ComfyUIPrompt {
  const wf: ComfyUIPrompt = {
    'f:load': {
      class_type: 'VHS_LoadVideo',
      inputs: {
        video: o.clip, force_rate: 24, custom_width: o.width, custom_height: o.height,
        frame_load_cap: o.frames, skip_first_frames: 0, select_every_nth: 1,
      },
    },
  }
  // The keys' masks as one batch, in key order (core nodes: LoadImage → ImageBatch → ImageToMask).
  let batch: [string, number] = ['f:key0', 0]
  o.keys.forEach((k, i) => {
    wf[`f:key${i}`] = { class_type: 'LoadImage', inputs: { image: k.mask, upload: 'image' } }
    if (i === 0) return
    wf[`f:batch${i}`] = { class_type: 'ImageBatch', inputs: { image1: batch, image2: [`f:key${i}`, 0] } }
    batch = [`f:batch${i}`, 0]
  })
  wf['f:masks'] = { class_type: 'ImageToMask', inputs: { image: batch, channel: 'red' } }
  wf['f:follow'] = {
    class_type: 'RaccoonFollowMark',
    inputs: { images: ['f:load', 0], masks: ['f:masks', 0], key_frames: o.keys.map((k) => k.frame).join(','), follow: o.follow },
  }
  if (o.follow && o.ckpt) {
    wf['f:ckpt'] = { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: o.ckpt } }
    wf['f:follow'].inputs.model = ['f:ckpt', 0]
  }
  wf['f:img'] = { class_type: 'MaskToImage', inputs: { mask: ['f:follow', 0] } }
  const save = (format: string, prefix: string, extra: Record<string, unknown>) => ({
    class_type: 'VHS_VideoCombine',
    inputs: {
      images: ['f:img', 0], frame_rate: 24, loop_count: 0, filename_prefix: prefix, format,
      pingpong: false, save_output: true, ...extra,
    },
  })
  wf['f:lossless'] = save('video/ffv1-mkv', `edit-video-marks/${o.name}`, { pix_fmt: 'gray' })
  wf['f:overlay'] = save('video/h264-mp4', `edit-video-marks/${o.name}-overlay`, { pix_fmt: 'yuv420p', crf: 18 })
  return wf
}
