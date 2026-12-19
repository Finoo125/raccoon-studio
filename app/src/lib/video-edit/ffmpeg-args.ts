import path from 'path'
import type { TransitionKind } from '@/types/movie'
import { stillInput } from './still-input'
import { audioFades, layersAt, windowPlan, type PlanAudio, type PlanSegment, type PlanVideo, type RenderPlan } from './plan'
import { crfFor, type ExportFormat, type VideoEncoder } from './export-presets'
import { grainStrength, spatialRadius, vignetteKey } from './spatial'
import { lineExpr } from './sound'
import type { LoudnormStats } from './loudness'

export type { ExportFormat } from './export-presets'

export interface ExportOptions {
  format: ExportFormat
  /** 0..100, 100 = best picture. */
  quality: number
  encoder: VideoEncoder
  /** Graded clips' colour tables by `PlanGrade.tableKey`, made beforehand (`grade-files.ts`). */
  tables?: Record<string, GradeTable>
  /** Vignette masks (grey PNGs) by `vignetteKey`, made beforehand (`grade-files.ts`). */
  masks?: Record<string, string>
  /** Even loudness: the target in LUFS and the first pass's measurement (`buildLoudnessArgs`). */
  loudness?: { target: number; stats: LoudnormStats }
  /** Finishing in this pass (spec §7 Export): the grade's Sharpening 30 and Grain 20 on the whole picture, after titles. */
  finish?: { sharpen: boolean; grain: boolean }
  /** Titles' PNGs by clip id, drawn by the browser at the export size, and where each sits (`title-files.ts`). */
  titles?: Record<string, { path: string; x: number; y: number }>
}

export interface GradeTable { kind: 'cube' | 'hald'; path: string }

/**
 * A path as a filter option value, escaped for ffmpeg's two parsers: the option parser (`\` before `'` and `:`), then
 * the graph's (single-quoted; a `'` closes the quote, is escaped, and reopens it). Forward slashes. An apostrophe in
 * a user's folder (O'Brien) broke every graded export before.
 */
export const filterPath = (p: string) => {
  const option = p.replace(/\\/g, '/').replace(/[':]/g, '\\$&')
  return `'${option.replace(/'/g, "'\\''")}'`
}

/** The one mapping from a transition to ffmpeg's `xfade` name (the preview's shaders port the same formulas). */
export const XFADE_NAME: Record<TransitionKind, string> = {
  fade: 'fade', fadeblack: 'fadeblack', fadewhite: 'fadewhite', wipeleft: 'wipeleft',
  slideleft: 'slideleft', zoomin: 'zoomin', circleopen: 'circleopen', hblur: 'hblur',
}

/** Seconds as ffmpeg reads them: no float noise, no trailing zeros. */
const s = (sec: number) => String(Number(sec.toFixed(6)))
const BT709 = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709'
const ACCURATE = 'flags=accurate_rnd+full_chroma_int+full_chroma_inp'

/** The same per-pixel expression on all three planes (gbrp: G, B, R). */
const lut2 = (expr: string) => `lut2=c0='${expr}':c1='${expr}':c2='${expr}'`

/**
 * The Photo Editor's unsharp mask (box blur, `o + a·(o − blur)`, clamped), forking the chain at `split`: `avgblur` is
 * the box blur (48–52 dB against the Photo Editor; ffmpeg's own `unsharp` is another kernel, Results #9).
 */
const unsharp = (r: number, a: number, L: string) =>
  `split[${L}o][${L}s];[${L}s]avgblur=sizeX=${r}:sizeY=${r}[${L}b];[${L}o][${L}b]${lut2(`clip(x+(x-y)*${a}+0.5,0,255)`)}`

/**
 * A graded picture (spec §4.1), on the picture between its scale/crop and its pad (bars are never graded): BT.709 into
 * planar RGB, texture and clarity, the colour table, vignette, sharpening, BT.709 back, then grain on luma. `extra` adds
 * an input (a Hald image, a vignette mask) and returns its number. '' when the grade changes nothing here.
 */
function gradeChain(v: PlanVideo, opts: ExportOptions, extra: (path: string) => number, label: string): string {
  const g = v.grade!
  const steps: string[] = []
  if (g.texture.a) steps.push(unsharp(g.texture.r, g.texture.a, `${label}t`))
  if (g.clarity.a) steps.push(unsharp(g.clarity.r, g.clarity.a, `${label}c`))
  if (g.tableKey) {
    const t = opts.tables?.[g.tableKey]
    if (!t) throw new Error(`The colour of "${v.name}" is not ready`)
    // A Hald is a second input. `haldclut` misreads planar RGB (17 dB on gbrp, 64 dB on packed rgb24, measured), so
    // the picture is repacked (lossless) in front of it, and back after it for the filters that follow.
    steps.push(t.kind === 'cube'
      ? `lut3d=file=${filterPath(t.path)}:interp=trilinear`
      : `format=rgb24[${label}g];[${label}g][${extra(t.path)}:v]haldclut=interp=trilinear,format=gbrp`)
  }
  if (g.vignette) {
    const mask = opts.masks?.[vignetteKey(g.box, g.vignette)]
    if (!mask) throw new Error(`The vignette of "${v.name}" is not ready`)
    const how = g.vignette > 0 ? 'clip(x*y/255+0.5,0,255)' : 'clip(x*255/max(y,1)+0.5,0,255)'
    steps.push(`format=gbrp[${label}p];[${extra(mask)}:v]format=gbrp[${label}m];[${label}p][${label}m]${lut2(how)}`)
  }
  if (g.sharpen.a) steps.push(unsharp(g.sharpen.r, g.sharpen.a, `${label}s`))
  const noise = g.grain > 0 ? `noise=c0s=${grainStrength(g.grain)}:c0f=t+u` : ''
  if (steps.length === 0) return noise
  // Accurate rounding and full chroma: the defaults darken every channel 1.5–1.9 levels on the way back (measured).
  const toRgb = `scale=in_color_matrix=bt709:${ACCURATE},format=gbrp`
  const back = `scale=out_color_matrix=bt709:out_range=tv:${ACCURATE},format=yuv420p`
  return [toRgb, ...steps, back, ...(noise ? [noise] : [])].join(',')
}

/**
 * Microseconds every retimed frame is moved late, so a source frame exactly between two output frames always goes to
 * the later one, as in the preview (`TIE_SEC`). Without it `setpts` rounding sent 10 of 48 frames of a 2× clip to the
 * other side (Results #22). The timebase is microseconds first, so the nudge is not rounded away.
 */
const TIE_US = 50

type Piece = { from: number; fileSec: number; rate: number; at: number }

/**
 * A retimed clip's segments as pieces of one source-time → output-time line: each motion segment maps its file time
 * linearly from its first output frame, as the preview's `pickTime` does; a freeze is a jump, so `fps` repeats the
 * frame before it for the freeze's length. A piece holds the file times after `from` (after its freeze's frame, +1 ms,
 * the preview's hold pick). A freeze first or last gets a piece of its own around it.
 */
export function retimePieces(segs: PlanSegment[], fps: number): Piece[] {
  const out: Piece[] = []
  let afterHold = false
  segs.forEach((g, i) => {
    if (g.rate === 0) {
      if (out.length === 0) out.push({ from: -Infinity, fileSec: g.fileSec, rate: 1, at: g.startFrame / fps })
      if (i === segs.length - 1) out.push({ from: g.fileSec + 0.001, fileSec: g.fileSec, rate: 1, at: (g.startFrame + g.frames) / fps })
      afterHold = true
      return
    }
    out.push({ from: out.length === 0 ? -Infinity : afterHold ? g.fileSec + 0.001 : g.fileSec, fileSec: g.fileSec, rate: g.rate, at: g.startFrame / fps })
    afterHold = false
  })
  return out
}

/**
 * The pieces as one flat ffmpeg expression in T (seconds into the clip): the first piece, then per later piece the jump
 * at its start (a freeze, or a frame's rounding) and its slope. Flat, so a long curve stays parseable.
 */
export function retimeExpr(pieces: Piece[]): string {
  const f = (p: Piece, t: number) => p.at + (t - p.fileSec) / p.rate
  const [p0] = pieces
  const next = pieces[1]?.from
  let expr = `${s(p0.at)}+(${next === undefined ? 'T' : `min(T,${s(next)})`}-${s(p0.fileSec)})/${s(p0.rate)}`
  for (let i = 1; i < pieces.length; i++) {
    const p = pieces[i]
    const jump = f(p, p.from) - f(pieces[i - 1], p.from)
    const to = pieces[i + 1]?.from
    if (Math.abs(jump) > 1e-9) expr += `+${s(jump)}*gt(T,${s(p.from)})`
    expr += to === undefined ? `+(max(T,${s(p.from)})-${s(p.from)})/${s(p.rate)}` : `+(clip(T,${s(p.from)},${s(to)})-${s(p.from)})/${s(p.rate)}`
  }
  return expr
}

/**
 * A retimed clip's picture (spec §4.4) up to its `fps`: the source range it needs (a second either side), its time line
 * from `retimeExpr`, then `fps` picks the frames (slot k: the last frame before (k + 1/2) frames, as `pickTime`). One
 * branch: a split into a branch per segment joined by concat dropped frames (10 of 120 on a 0.5× clip with a freeze).
 * A window (Check this frame) skips into the result.
 */
function retimed(v: PlanVideo, fps: number): string {
  if (v.dir === -1) throw new Error(`"${v.name}" plays backwards: wait until it is made`)
  const segs = v.segments!
  const from = Math.max(0, Math.min(...segs.map((g) => g.fileSec)) - 1)
  const to = Math.max(...segs.map((g) => g.fileSec + (g.frames * g.rate) / fps)) + 1
  const skip = v.skipFrames ? `trim=start_frame=${v.skipFrames},setpts=PTS-STARTPTS,` : ''
  return `trim=start=${s(from)}:end=${s(to)},settb=1/1000000,setpts='(${retimeExpr(retimePieces(segs, fps))})/TB+${TIE_US}',fps=${fps}:start_time=0,${skip}`
}

/** A clockwise quarter turn, by turns (`transpose=1` is 90° clockwise, `transpose=2` 90° the other way). */
const TURN = ['', 'transpose=1,', 'transpose=1,transpose=1,', 'transpose=2,']

function videoChain(v: PlanVideo, input: number, plan: RenderPlan, out: string, opts: ExportOptions, extra: (path: string) => number): string {
  const { width: W, height: H, fps } = plan
  const len = v.frames / fps
  const graded = v.grade ? gradeChain(v, opts, extra, out) : ''
  const at = (s: string) => (graded ? `${s},${graded}` : s)
  // A followed fill moves its crop along the free axis by clip frame (`followOffset` in the preview).
  const follow = v.follow ? `:${v.follow.axis}='${lineExpr(v.follow.line, 'n')}'` : ''
  const c = v.cropPx
  const shape = v.frame === 'crop' && c
    ? at(`crop=${c.w}:${c.h}:${c.x}:${c.y},scale=${W}:${H}`)
    : v.frame !== 'fit'
      ? at(`scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}${follow}`)
      : `${at(`scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2`)},pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black`
  // The user's turn and mirror (spec §4.5), on the upright picture (ffmpeg turned a phone clip upright already).
  const view = v.view ? `${TURN[v.view.turn]}${v.view.mirror ? 'hflip,' : ''}` : ''
  const cut = v.kind === 'image' ? stillInput(v.assetPath, fps, 0).filter : v.segments ? retimed(v, fps) : `trim=start=${s(v.srcInSec)}:end=${s(v.srcInSec + len)},setpts=PTS-STARTPTS,`
  // fps can land a frame short of the plan, and a file can be shorter than its probe said; clone the last frame as long
  // as needed (stop=-1: the trim ends the stream), then cut to exactly the planned count, so every
  // xfade offset below stays on the frame it was computed for. The timebase is one frame (1/fps), not microseconds:
  // with µs, rounded offsets add up and a transition's progress drifts (a 0.5 wipe landed one column off).
  return `[${input}:v]${cut}${view}${BT709},fps=${fps},${shape},setsar=1,format=yuv420p,`
    + `tpad=stop_mode=clone:stop=-1,trim=end_frame=${v.frames},setpts=PTS-STARTPTS,settb=1/${fps}[${out}]`
}

/**
 * Remove hiss and hum (spec §4.7): FFT denoise, 12 dB off a noise floor set at -35 dB. Measured on tone bursts over
 * white hiss at -42, -52 and -64 dB: the gaps 10-12 dB quieter, the tone within 0.7 dB. Noise tracking (`tn=1`) or the
 * default floor took only 1-4 dB off the louder hiss. Never on music, which it smears.
 */
const DENOISE = 'afftdn=nr=12:nf=-35'
/**
 * afftdn answers 1200 samples (25 ms at 48 kHz) late, which put filtered voices behind the music, beats and ducking
 * (measured on a click, part 6): the chain pads the end by that much, filters, and cuts it off the start.
 */
export const HISS_DELAY_SEC = 0.025
const LOUDNORM = (target: number) => `loudnorm=I=${s(target)}:TP=-1.5:LRA=11`

function audioChain(a: PlanAudio, input: number, plan: RenderPlan, out: string): string {
  // The preview's stand-in for a sound being made: an export makes the real one first and never reaches this.
  if (a.standIn) throw new Error('A stand-in sound reached the export: its own sound is not made yet')
  const len = a.frames / plan.fps
  const { inSec: fadeIn, outSec: fadeOut } = audioFades(plan, a)
  const parts = [
    `atrim=start=${s(a.srcInSec)}:end=${s(a.srcInSec + len)}`, 'asetpts=PTS-STARTPTS',
    'aformat=sample_rates=48000:channel_layouts=stereo',
    ...(plan.sound.denoise && a.role !== 'music'
      ? [`apad=pad_dur=${s(HISS_DELAY_SEC)}`, DENOISE, `atrim=start=${s(HISS_DELAY_SEC)}`, 'asetpts=PTS-STARTPTS']
      : []),
    // The volume line is read once per 10 ms frame; Web Audio ramps per sample (sound-parity.mjs measures the gap).
    a.line.length > 0 ? `asetnsamples=n=480:p=0,volume=volume='${lineExpr(a.line)}':eval=frame` : `volume=${s(a.volume)}`,
  ]
  if (fadeIn > 0) parts.push(`afade=t=in:st=0:d=${s(fadeIn)}`)
  if (fadeOut > 0) parts.push(`afade=t=out:st=${s(Math.max(0, len - fadeOut))}:d=${s(fadeOut)}`)
  parts.push(`adelay=delays=${Math.round((a.startFrame / plan.fps) * 1000)}:all=1`)
  return `[${input}:a]${parts.join(',')}[${out}]`
}

function outputArgs(opts: ExportOptions, fps: number): string[] {
  const tags = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
  const q = String(crfFor(opts.quality))
  switch (opts.format) {
    case 'mp4': {
      const video = opts.encoder === 'h264_nvenc'
        ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', q, '-b:v', '0']
        : ['-c:v', 'libx264', '-preset', 'medium', '-crf', q]
      return [...video, '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-g', String(Math.max(1, Math.round(fps / 2))),
        '-bf', '2', '-flags', '+cgop', ...tags, '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart']
    }
    case 'webm':
      return ['-c:v', 'libvpx-vp9', '-crf', q, '-b:v', '0', '-row-mt', '1', ...tags, '-c:a', 'libopus', '-b:a', '160k']
    case 'prores':
      return ['-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', ...tags, '-c:a', 'pcm_s16le']
    case 'gif':
      return ['-an', '-loop', '0']
  }
}

/**
 * Inputs inside `cwd` as paths relative to it: ffmpeg is started in the projects folder, so a film's own files (its
 * assets, its made files) cost ~45 characters a path instead of ~130 (long-film round: 120 takes with their sound passed
 * Windows' 32,767-character command line). The filter graph is in a file already (`graphInFile`).
 */
export function relativeInputs(args: string[], cwd: string): string[] {
  const root = path.resolve(cwd)
  return args.map((a, i) => {
    if (args[i - 1] !== '-i') return a
    const rel = path.relative(root, path.resolve(a))
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : a
  })
}

/** What Windows' CreateProcess may take, less room for its quoting. */
export const COMMAND_LINE_LIMIT = 32_000

/**
 * A plain refusal when the command line would still be too long for Windows, instead of `spawn ENAMETOOLONG`.
 * ponytail: one `-i` per clip and per clip sound is kept on purpose (one shared input would make ffmpeg queue a late
 * clip's frames while the mix reads its sound); the upgrade past this is rendering in segments joined by concat.
 */
export function commandLineProblem(bin: string, args: string[], clips: number): string | null {
  const length = [bin, ...args].reduce((n, a) => n + a.length + 3, 0) // a space and quotes each
  return length > COMMAND_LINE_LIMIT ? `This film has too many clips for one export on Windows (${clips} clips). Export it in two parts.` : null
}

/** Why this plan cannot be exported (missing clips, an empty timeline), or null. */
export function exportProblem(plan: RenderPlan): string | null {
  if (plan.missing.length > 0) return `These clips are missing: ${plan.missing.join(', ')}`
  if (plan.durationFrames <= 0) return 'The timeline is empty'
  return null
}

/**
 * The picture half of the graph: every clip normalised (and graded), joined by xfade or concat, padded to the plan's
 * length. Inputs are the clips, then `soundInputs` sound files (added by the caller), then extras (Hald images,
 * vignette masks), each numbered in that order.
 */
function pictureGraph(plan: RenderPlan, opts: ExportOptions, soundInputs: number): { inputs: string[]; filters: string[]; extras: string[][]; out: string } {
  const problem = exportProblem(plan)
  if (problem) throw new Error(problem)
  const { fps } = plan
  const inputs: string[] = []
  const filters: string[] = []
  /** Inputs after the clips and sounds, each as its own arguments (a table, a mask, a title's looped PNG). */
  const extras: string[][] = []
  // Sound and no picture (music only): the sound plays over black.
  if (plan.video.length === 0) {
    filters.push(`color=c=black:s=${plan.width}x${plan.height}:r=${fps}:d=${s(plan.durationFrames / fps)},format=yuv420p,settb=1/${fps}[vblack]`)
    return { inputs, filters, extras, out: overlayTitles(plan, opts, 'vblack', filters, extras, soundInputs) }
  }
  const extraBase = plan.video.length + soundInputs
  const extra = (path: string) => extraBase + extras.push(['-i', path]) - 1
  plan.video.forEach((v, i) => {
    if (v.kind === 'image') inputs.push(...stillInput(v.assetPath, fps, v.frames / fps).args)
    else inputs.push('-i', v.assetPath)
    filters.push(videoChain(v, i, plan, `v${i}`, opts, extra))
  })

  let acc = 'v0'
  let accEnd = plan.video[0].frames
  plan.video.slice(1).forEach((v, k) => {
    const i = k + 1
    const out = `j${i}`
    if (v.transitionIn) {
      filters.push(`[${acc}][v${i}]xfade=transition=${XFADE_NAME[v.transitionIn.kind]}:duration=${s(v.transitionIn.frames / fps)}:offset=${s(v.startFrame / fps)}[${out}]`)
    } else {
      // concat always outputs µs; back to one frame, or a later xfade refuses the mismatched timebases.
      filters.push(`[${acc}][v${i}]concat=n=2:v=1:a=0,settb=1/${fps}[${out}]`)
    }
    acc = out
    accEnd = v.startFrame + v.frames
  })
  if (plan.durationFrames > accEnd) {
    filters.push(`[${acc}]tpad=stop_mode=add:stop_duration=${s((plan.durationFrames - accEnd) / fps)}:color=black[vpad]`)
    acc = 'vpad'
  }
  return { inputs, filters, extras, out: finishPicture(plan, opts, overlayTitles(plan, opts, acc, filters, extras, plan.video.length + soundInputs), filters) }
}

/** The export's finishing amounts, as the grade's own sliders (Sharpening 30, Grain 20: checked by eye, Results #27). */
const FINISH_SHARPEN = 0.45 // Sharpening 30 (× 1.5, as spatialOf)
const FINISH_GRAIN = 0.2

/** Sharpen and Film grain over the finished picture (titles included), as Generate Video's finishing does. */
function finishPicture(plan: RenderPlan, opts: ExportOptions, acc: string, filters: string[]): string {
  const steps = opts.finish ? finishSteps(plan.height, opts.finish) : []
  if (!steps.length) return acc
  filters.push(`[${acc}]${steps.join(',')}[fin]`)
  return 'fin'
}

function finishSteps(height: number, f: { sharpen: boolean; grain: boolean }): string[] {
  const steps: string[] = []
  if (f.sharpen) {
    steps.push(`scale=in_color_matrix=bt709:${ACCURATE},format=gbrp`, unsharp(spatialRadius(1, height), FINISH_SHARPEN, 'fs'),
      `scale=out_color_matrix=bt709:out_range=tv:${ACCURATE},format=yuv420p`)
  }
  if (f.grain) steps.push(`noise=c0s=${grainStrength(FINISH_GRAIN)}:c0f=t+u`)
  return steps
}

/**
 * The export's last step after ComfyUI's finishing: its picture with Sharpen and Film grain (on the finished frames:
 * grained first, RIFE smears the noise and an upscale blows it up) at the export's own quality, with `sound`'s sound.
 * ComfyUI's grain node took 76 % of the finishing time on the processor, and copying its near-lossless save ignored the
 * quality setting (2:25 came out as 2.78 GB; 2.2 release test, B-41 and B-42).
 */
export function buildFinishedArgs(picture: string, sound: string, out: string, o: { height: number; fps: number; quality: number; encoder: VideoEncoder; sharpen: boolean; grain: boolean }): string[] {
  const look = finishSteps(o.height, o)
  return ['-v', 'error', '-y', '-i', picture, '-i', sound, '-filter_complex', `[0:v]${[BT709, ...look].join(',')}[v]`,
    '-map', '[v]', '-map', '1:a?', ...outputArgs({ format: 'mp4', quality: o.quality, encoder: o.encoder }, o.fps), '-c:a', 'copy', out]
}

/**
 * Titles over the picture (spec §4.3): each title's PNG (the browser's drawing, at the export size) looped for the
 * title's length, faded in and out on its alpha, moved to its start and overlaid at its place. A title without a PNG
 * is left out, so a plan without titles builds the same graph as before.
 */
function overlayTitles(plan: RenderPlan, opts: ExportOptions, acc: string, filters: string[], extras: string[][], extraBase: number): string {
  const { fps } = plan
  let out = acc
  ;(plan.titles ?? []).forEach((t, j) => {
    const file = opts.titles?.[t.clipId]
    if (!file) return
    const k = extraBase + extras.push(['-loop', '1', '-framerate', String(fps), '-t', s(t.frames / fps), '-i', file.path]) - 1
    const len = t.frames / fps
    const fades = [
      ...(t.fadeInFrames > 0 ? [`fade=t=in:st=0:d=${s(t.fadeInFrames / fps)}:alpha=1`] : []),
      ...(t.fadeOutFrames > 0 ? [`fade=t=out:st=${s(len - t.fadeOutFrames / fps)}:d=${s(t.fadeOutFrames / fps)}:alpha=1`] : []),
    ]
    // Frame-numbered: the title stream counts from its own start, moved to the title's start (negative inside a
    // Check this frame window that begins mid-title); `enable` keeps it to its frames.
    const shift = t.startFrame === 0 ? '' : t.startFrame > 0 ? `+${t.startFrame}` : `${t.startFrame}`
    filters.push(`[${k}:v]${['format=rgba', ...fades, `settb=1/${fps}`, `setpts=PTS-STARTPTS${shift}`].join(',')}[t${j}]`)
    filters.push(`[${out}][t${j}]overlay=x=${file.x}:y=${file.y}:eof_action=pass:enable='between(n,${t.startFrame},${t.startFrame + t.frames - 1})'[o${j}]`)
    out = `o${j}`
  })
  return out
}

/**
 * The sound half: every sound normalised and shaped, mixed onto silence as long as the plan (`amix normalize=0`, so
 * nothing is turned down for being mixed), its inputs numbered from `firstInput`. `after` runs on the mix.
 */
export function soundGraph(plan: RenderPlan, firstInput: number, after = ''): { inputs: string[]; filters: string[]; out: string } {
  const inputs: string[] = []
  const sounds: string[] = ['base']
  const filters = [`anullsrc=r=48000:cl=stereo,atrim=0:${s(plan.durationFrames / plan.fps)}[base]`]
  plan.audio.forEach((a, j) => {
    inputs.push('-i', a.assetPath)
    filters.push(audioChain(a, firstInput + j, plan, `a${j}`))
    sounds.push(`a${j}`)
  })
  filters.push(`[${sounds.join('][')}]amix=inputs=${sounds.length}:duration=first:normalize=0${after ? `,${after}` : ''}[aout]`)
  return { inputs, filters, out: 'aout' }
}

/** Even loudness, pass 1: only the sounds, mixed and measured (`parseLoudnorm` reads its stderr). Null without sound. */
export function buildLoudnessArgs(plan: RenderPlan): string[] | null {
  if (plan.audio.length === 0 || plan.sound.loudnessLufs === null || plan.durationFrames <= 0) return null
  const g = soundGraph(plan, 0, `${LOUDNORM(plan.sound.loudnessLufs)}:print_format=json`)
  return ['-hide_banner', '-nostats', ...g.inputs, '-filter_complex', g.filters.join(';'), '-map', `[${g.out}]`, '-f', 'null', '-']
}

/** One ffmpeg call for the whole plan: every clip normalised, joined by xfade or concat, sound mixed onto silence. */
export function buildExportArgs(plan: RenderPlan, opts: ExportOptions, outputPath: string): { args: string[]; durationSec: number } {
  const { fps } = plan
  const total = plan.durationFrames / fps
  const { inputs, filters, extras, out: acc } = pictureGraph(plan, opts, opts.format === 'gif' ? 0 : plan.audio.length)

  let vOut = acc
  if (opts.format === 'gif') {
    filters.push(`[${acc}]fps=12,scale=480:-2:flags=lanczos,split[g0][g1]`, '[g0]palettegen[pal]', '[g1][pal]paletteuse[gif]')
    vOut = 'gif'
  }

  const maps = ['-map', `[${vOut}]`]
  if (opts.format !== 'gif') {
    const L = opts.loudness
    const even = L
      ? `${LOUDNORM(L.target)}:measured_I=${s(L.stats.input_i)}:measured_TP=${s(L.stats.input_tp)}:measured_LRA=${s(L.stats.input_lra)}`
        + `:measured_thresh=${s(L.stats.input_thresh)}:offset=${s(L.stats.target_offset)}:linear=true:print_format=json,aresample=48000`
      : ''
    const g = soundGraph(plan, plan.video.length, even)
    inputs.push(...g.inputs)
    filters.push(...g.filters)
    maps.push('-map', `[${g.out}]`)
  }

  for (const a of extras) inputs.push(...a)

  const args = [
    '-y', ...inputs,
    '-filter_complex', filters.join(';'),
    ...maps,
    '-t', s(total),
    ...(opts.format === 'gif' ? [] : ['-r', String(fps)]),
    ...outputArgs(opts, fps),
    outputPath,
  ]
  return { args, durationSec: total }
}

/**
 * What Check this frame renders for `frame` (the window `w`, starting at output frame `from`): that frame, or inside a
 * transition the whole transition. Its tables are the only ones the frame needs baked.
 */
export function frameWindow(plan: RenderPlan, frame: number): { w: RenderPlan; from: number } {
  const L = layersAt(plan, frame)
  const t = L.b?.v.transitionIn
  const from = L.b && t ? L.b.v.startFrame : frame
  const to = L.b && t ? L.b.v.startFrame + t.frames - 1 : frame
  return { w: windowPlan(plan, from, to), from }
}

/**
 * Check this frame (spec §4.1): one output frame through the export's own graph, as a PNG (BT.709, as the preview and
 * the checks read pictures), tagged sRGB: a browser colour-manages a PNG, and a BT.709 transfer tag (gAMA, cICP) made
 * it show the midtones ~6 levels darker than the preview, which draws the same values untouched. Inside a transition the whole transition renders, so xfade has both clips in full, and
 * the frame is picked from it; elsewhere only that frame renders.
 */
export function buildFrameArgs(plan: RenderPlan, frame: number, files: Pick<ExportOptions, 'tables' | 'masks' | 'titles'>, outputPng: string): string[] {
  const { w, from } = frameWindow(plan, frame)
  // Each video file is seeked to its window (decoding from the keyframe before it, not from the file's start); the
  // chain then trims from 0. Its first frame and setpts=PTS-STARTPTS give the same frames as the export's trim. A
  // retimed clip's segments are in file time, so its file is read from the start.
  const seeks = w.video.map((v) => (v.kind === 'video' && !v.segments ? v.srcInSec : 0))
  const { inputs, filters, extras, out } = pictureGraph({ ...w, video: w.video.map((v, i) => (seeks[i] ? { ...v, srcInSec: 0 } : v)) },
    { format: 'mp4', quality: 100, encoder: 'libx264', ...files }, 0)
  for (let j = 0, k = 0; j < inputs.length; j++) {
    if (inputs[j] !== '-i') continue
    if (seeks[k]) { inputs.splice(j, 0, '-ss', s(seeks[k])); j += 2 }
    k++
  }
  filters.push(`[${out}]select=eq(n\\,${frame - from}),scale=in_color_matrix=bt709:in_range=tv:out_range=pc:${ACCURATE},format=rgb24,setparams=color_primaries=bt709:color_trc=iec61966-2-1[still]`)
  for (const a of extras) inputs.push(...a)
  return ['-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[still]', '-an', '-frames:v', '1', '-update', '1', outputPng]
}
