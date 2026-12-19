import fs from 'fs'
import os from 'os'
import path from 'path'
import { randomUUID } from 'crypto'
import type { ComfyUIPrompt } from '@/types/comfyui'
import { buildVideoFinishPrompt } from '@/lib/workflows/video-finish'
import { clipRoot } from '@/lib/video/clip-root'
import { runComfyVideo } from '@/lib/video-edit/comfy-video'
import { chunkPlan, concatClips, sliceTimes } from '@/lib/video-edit/comfy-chunks'
import { finishMaxSec } from '@/lib/video-edit/export-request'
import { buildFinishedArgs } from '@/lib/video-edit/ffmpeg-args'
import type { VideoEncoder } from '@/lib/video-edit/export-presets'
import { probeMedia } from './ffprobe'
import { runFfmpeg } from './run-ffmpeg'

/** Where an export waits for its ComfyUI finishing: inside ComfyUI's output folder, outside the Gallery's. */
export const FINISH_FOLDER = 'video-editing-finish'
const FINISH_TIMEOUT_MS = 30 * 60_000

/** RIFE and the upscale on ComfyUI, then sharpen and grain on the finished frames in the last ffmpeg pass. */
export interface FinishPost { rife: boolean; upscale: boolean; sharpen: boolean; grain: boolean }

/** Smoother motion (24 → 36 fps) and Upscale 1.5× over an export's own frames, as Generate Video does them. */
export function finishGraph(passRel: string, post: Pick<FinishPost, 'rife' | 'upscale'>, prefix: string, chunk?: Parameters<typeof buildVideoFinishPrompt>[3]): ComfyUIPrompt {
  return buildVideoFinishPrompt({ file: passRel, location: 'output' }, { rife: post.rife, upscale: post.upscale }, prefix, chunk)
}

/**
 * Finish an export on ComfyUI (spec §7 Export): the ffmpeg pass (`pass`, inside ComfyUI's output folder) goes through
 * `finishGraph`, and its near-lossless result is encoded into `out` as any export is (`buildFinishedArgs`): the chosen
 * quality, sharpen and grain, BT.709 tags, the pass's sound. `signal` cancels it (the ComfyUI job is taken back).
 * A pass longer than ComfyUI can hold at once (`finishMaxSec`, or `RACCOON_FINISH_CHUNK_SEC`) is finished in chunks
 * (`chunkPlan`) and joined; `onPart(i, n)` says which chunk starts, `onEncode` that the last encode does. `passFps`:
 * the pass's frame rate (24 before Smoother motion, else the export's).
 */
export async function finishInComfy(pass: string, post: FinishPost, out: string, signal: AbortSignal,
  { quality, encoder, passFps = 24, onPart, onEncode }: { quality: number; encoder: VideoEncoder; passFps?: number; onPart?: (i: number, n: number) => void; onEncode?: () => void }): Promise<void> {
  const root = clipRoot('output')
  if (!root) throw new Error('ComfyUI’s output folder is not known')
  const passRel = path.relative(root, pass).split(path.sep).join('/')
  const what = post.rife && post.upscale ? 'Smoother motion and upscale' : post.rife ? 'Smoother motion' : 'Upscale'
  const probe = await probeMedia(pass)
  const frames = Math.round(probe.videoDurationSec * passFps)
  const chunkSec = Number(process.env.RACCOON_FINISH_CHUNK_SEC) || finishMaxSec({ width: probe.width ?? 1920, height: probe.height ?? 1080 }, passFps, { rife: post.rife, upscale: post.upscale })
  const chunks = chunkPlan(frames, chunkSec * passFps, post.rife ? 36 / passFps : null)
  const made: string[] = []
  const joined = path.join(os.tmpdir(), `raccoon-finish-${randomUUID()}.mp4`)
  try {
    for (const [i, c] of chunks.entries()) {
      if (signal.aborted) throw new Error(`${what} was cancelled`)
      if (chunks.length > 1) onPart?.(i + 1, chunks.length)
      const id = randomUUID()
      const file = path.join(os.tmpdir(), `raccoon-finish-${id}.mp4`)
      made.push(file)
      const graph = finishGraph(passRel, post, `${FINISH_FOLDER}/${id}`, chunks.length > 1 ? { ...sliceTimes(c, passFps, i === chunks.length - 1), keep: c.keep } : undefined)
      await runComfyVideo(graph, file, { what: chunks.length > 1 ? `${what} (part ${i + 1} of ${chunks.length})` : what, timeoutMs: FINISH_TIMEOUT_MS, signal })
    }
    if (signal.aborted) throw new Error(`${what} was cancelled`)
    onEncode?.()
    if (made.length > 1) await concatClips(made, joined)
    const picture = made.length > 1 ? joined : made[0]
    const height = (await probeMedia(picture)).height ?? 1080
    const encode = (e: VideoEncoder) => runFfmpeg(buildFinishedArgs(picture, pass, out, { height, fps: post.rife ? 36 : passFps, quality, encoder: e, sharpen: post.sharpen, grain: post.grain }), signal)
    try {
      await encode(encoder)
    } catch (err) {
      // No working NVENC for this size or driver: the processor's encoder, as the pass itself does.
      if (signal.aborted || encoder !== 'h264_nvenc') throw err
      await encode('libx264')
    }
  } finally {
    for (const f of [...made, joined]) fs.rmSync(f, { force: true })
  }
}
