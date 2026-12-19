/**
 * Live-test helpers for Edit Video's Mark an area (the measurement round and the regression legs): a mark made the
 * page's way (a still of the frame at the render size, Click to select's SAM graph or a drawn rectangle), its follow,
 * and how much a render changed inside the mark and outside it. Test-only: nothing in the app imports this.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { frameAt, renderGraph, rgb } from './live-render'
import { h3EditFrames, h3EditSize } from './minimax-h3'
import { selectGraph, SAM3_FILE, type SelectPoint } from './edit-select'
import { followGraph } from './edit-follow'
import { probeMedia } from '@/lib/movies/ffprobe'
import { framesFromDuration } from '@/lib/video/edit-source'
import type { MarkKey } from '@/lib/video/edit-marks'
import type { VideoGenerationParams } from '@/types/video-workflow'
import type { ComfyUIPrompt } from '@/types/comfyui'

export interface Env { base: string; outputDir: string; inputDir: string }

/** A clip's facts as the page probes them, the size the edit renders at and its rendered length. */
export async function clipFacts(env: Env, clip: string) {
  const p = await probeMedia(path.join(env.inputDir, clip))
  const form = {
    editSourceWidth: p.width, editSourceHeight: p.height, editSourceFrames: framesFromDuration(p.videoDurationSec),
    editSourceHasAudio: p.hasAudio, editSourceFps: p.fps, vramMode: 'medium',
  } as VideoGenerationParams
  return { form, size: h3EditSize(form)!, frames: h3EditFrames(form.editSourceFrames!)! }
}

/**
 * A mark on frame 0 and its follow. `points` = Click to select; with `rect` the SAM box of the points 15 % larger
 * (what a user drawing round it gets), or a rectangle given outright (render pixels).
 */
export async function makeTrack(env: Env, o: {
  clip: string; name: string; prefix: string; follow: boolean
  points?: SelectPoint[]; rect?: true | { x: number; y: number; w: number; h: number }
}): Promise<{ keys: MarkKey[]; track: string; trackFile: string }> {
  const { size, frames } = await clipFacts(env, o.clip)
  const still = `edit-mark-${o.name}-still.png`
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(env.inputDir, o.clip), '-vf',
    `scale=${size.w}:${size.h}:force_original_aspect_ratio=increase,crop=${size.w}:${size.h}`, '-frames:v', '1', path.join(env.inputDir, still)])
  const mask = `edit-mark-${o.name}-mask.png`
  let box = typeof o.rect === 'object' ? o.rect : null
  if (o.points) {
    const sel = selectGraph(still, SAM3_FILE.name, o.points)
    sel['s:out'] = { class_type: 'SaveImage', inputs: { images: ['s:mimg', 0], filename_prefix: `${o.prefix}/masks/${o.name}` } } as ComfyUIPrompt[string]
    const samMask = (await renderGraph(env.base, sel, `select ${o.name}`, env.outputDir)).files[0]
    if (o.rect === true) {
      const px = rgb(samMask, size.w, size.h)
      let x0 = size.w, y0 = size.h, x1 = 0, y1 = 0
      for (let y = 0; y < size.h; y++) for (let x = 0; x < size.w; x++) {
        if (px[3 * (y * size.w + x)] > 127) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
      }
      const gx = Math.round((x1 - x0) * 0.15), gy = Math.round((y1 - y0) * 0.15)
      box = { x: Math.max(0, x0 - gx), y: Math.max(0, y0 - gy), w: x1 - x0 + 2 * gx, h: y1 - y0 + 2 * gy }
    } else {
      fs.copyFileSync(samMask, path.join(env.inputDir, mask))
    }
  }
  if (box) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=black:s=${size.w}x${size.h}`, '-vf',
      `drawbox=x=${box.x}:y=${box.y}:w=${box.w}:h=${box.h}:color=white:t=fill`, '-frames:v', '1', path.join(env.inputDir, mask)])
  }
  const keys: MarkKey[] = [{ frame: 0, image: still, mask }]
  const f = await renderGraph(env.base, followGraph({
    clip: o.clip, width: size.w, height: size.h, frames, keys, follow: o.follow, ckpt: o.follow ? SAM3_FILE.name : null, name: `live-${o.name}`,
  }), `follow ${o.name}`, env.outputDir)
  const trackFile = f.files.find((x) => x.endsWith('.mkv'))!
  return { keys, trackFile, track: `${path.relative(env.outputDir, trackFile).split(path.sep).join('/')} [output]` }
}

/** The clip loaded and saved with no edit (VideoHelperSuite + SaveVideo): what "unchanged" can mean at best. */
export async function clipFloor(env: Env, clip: string, prefix: string): Promise<string> {
  const { size, frames } = await clipFacts(env, clip)
  const wf = {
    '1': { class_type: 'VHS_LoadVideo', inputs: { video: clip, force_rate: 24, custom_width: size.w, custom_height: size.h, frame_load_cap: frames, skip_first_frames: 0, select_every_nth: 1 } },
    '2': { class_type: 'CreateVideo', inputs: { images: ['1', 0], fps: 24, audio: ['1', 2] } },
    '3': { class_type: 'SaveVideo', inputs: { video: ['2', 0], filename_prefix: `${prefix}/floor`, format: 'mp4', 'format.codec': 'h264', 'format.codec.encoding': 're-encode', 'format.codec.encoding.crf': 12 } },
  } as unknown as ComfyUIPrompt
  return (await renderGraph(env.base, wf, `floor ${clip}`, env.outputDir)).files.find((f) => f.endsWith('.mp4'))!
}

/** 1/4 of the render size: enough for "changed inside, kept outside". */
const W = 152, H = 264
const grey = (px: Buffer) => { const g = new Uint8Array(W * H); for (let i = 0; i < g.length; i++) g[i] = (px[3 * i] + px[3 * i + 1] + px[3 * i + 2]) / 3; return g }
/** Marked cells, and cells at least `r` cells (32 px at the render size) from any marked one: outside the paste and its soft edge. */
function regions(mask: Uint8Array, r = 8) {
  const marked = mask.map((v) => (v > 127 ? 1 : 0))
  const near = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!marked[y * W + x]) continue
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const yy = y + dy, xx = x + dx
      if (yy >= 0 && yy < H && xx >= 0 && xx < W) near[yy * W + xx] = 1
    }
  }
  return { marked, outside: near.map((v) => 1 - v) }
}
const meanWhere = (a: Buffer, b: Buffer, sel: Uint8Array) => {
  let s = 0, n = 0
  for (let i = 0; i < sel.length; i++) {
    if (!sel[i]) continue
    s += (Math.abs(a[3 * i] - b[3 * i]) + Math.abs(a[3 * i + 1] - b[3 * i + 1]) + Math.abs(a[3 * i + 2] - b[3 * i + 2])) / 3
    n++
  }
  return n ? s / n : 0
}

/** Mean change of `result` against `source` inside the followed mark and outside it, over the frames at `secs`. */
export function markDiffs(source: string, result: string, trackFile: string, tmp: string, secs = [1, 2, 3, 4]): { inside: number; outside: number } {
  let inside = 0, outside = 0
  const tag = path.basename(result).replace(/\W+/g, '_')
  for (const sec of secs) {
    const s = rgb(frameAt(source, sec, path.join(tmp, `${tag}-s${sec}.png`)), W, H)
    const o = rgb(frameAt(result, sec, path.join(tmp, `${tag}-r${sec}.png`)), W, H)
    const m = regions(grey(rgb(frameAt(trackFile, sec, path.join(tmp, `${tag}-m${sec}.png`)), W, H)))
    inside += meanWhere(s, o, m.marked) / secs.length
    outside += meanWhere(s, o, m.outside) / secs.length
  }
  return { inside: +inside.toFixed(1), outside: +outside.toFixed(2) }
}
