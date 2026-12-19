import type { ComfyUIPrompt } from '@/types/comfyui'

/**
 * Video Editing's Follow the face (spec §4.6, Results #6): core SAM 3.1 tracks one face, found by the text "face" on
 * every frame, through a file read from its path at `size`; the masks are saved as a grey FFV1 clip (lossless), outside
 * the Gallery's folders, and the app reads them back as boxes (`face-mask.ts`). `part`: only `count` frames from frame
 * `skip` on, read at `rate` a second (0 = the file's own; `skip` and `count` are at that rate, count 0 = to the end).
 */
export function faceGraph(
  path: string, ckpt: string, prefix: string, size: { w: number; h: number },
  part: { rate: number; skip: number; count: number } = { rate: 0, skip: 0, count: 0 },
): ComfyUIPrompt {
  return {
    'face:ckpt': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
    'face:text': { class_type: 'CLIPTextEncode', inputs: { text: 'face', clip: ['face:ckpt', 1] } },
    'face:load': {
      class_type: 'VHS_LoadVideoPath',
      inputs: { video: path, force_rate: part.rate, custom_width: size.w, custom_height: size.h, frame_load_cap: part.count, skip_first_frames: part.skip, select_every_nth: 1 },
    },
    'face:track': {
      class_type: 'SAM3_VideoTrack',
      inputs: { images: ['face:load', 0], model: ['face:ckpt', 0], conditioning: ['face:text', 0], detection_threshold: 0.5, max_objects: 1, detect_interval: 1 },
    },
    'face:mask': { class_type: 'SAM3_TrackToMask', inputs: { track_data: ['face:track', 0], object_indices: '' } },
    'face:img': { class_type: 'MaskToImage', inputs: { mask: ['face:mask', 0] } },
    'face:save': {
      class_type: 'VHS_VideoCombine',
      inputs: { images: ['face:img', 0], frame_rate: 24, loop_count: 0, filename_prefix: prefix, format: 'video/ffv1-mkv', pix_fmt: 'gray', pingpong: false, save_output: true },
    },
  }
}
