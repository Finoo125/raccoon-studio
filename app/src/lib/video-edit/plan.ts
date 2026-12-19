import { LOUDNESS_LUFS, type AudioRole, type ClipGrade, type MovieAsset, type MovieClip, type MovieProject, type ProjectSound, type TitleSpec, type TransitionKind } from '@/types/movie'
import { clipLength, videoTrack } from './timeline'
import { frameBox, followOffset, type FrameBox } from './frame-box'
import { gradeTableKey, gradeTableSize, hash, isNeutralGrade } from './grade'
import { spatialOf, type Spatial } from './spatial'
import { planLine, type PlanLine } from './sound'
import { clipSegments, isRetimed, mediaLength, mediaToOutput, outputToMedia, playbackToMedia, rateAt } from './timing'
import { clipNeeds, specKey, type DeriveSpec, type DerivedFiles } from './derive-spec'

/**
 * The render plan: the project compiled to whole frames at the output fps. The ffmpeg export (`ffmpeg-args.ts`) and
 * the browser preview (`components/video-edit/engine`) both read it, so "what is on screen at frame N" is decided once.
 */

export interface PlanVideo {
  clipId: string
  /** '' when the clip's file is missing (it is then also named in `RenderPlan.missing`). */
  assetPath: string
  kind: 'video' | 'image'
  name: string
  /** On the output timeline, in output frames. */
  startFrame: number
  frames: number
  /** Source time at startFrame. */
  srcInSec: number
  /** The picture's size after the user's turn (and the file's own rotation). */
  srcWidth: number
  srcHeight: number
  frame: 'fit' | 'fill' | 'crop'
  /** The user's turn and mirror (spec §4.5), applied to the upright picture before any crop; absent = neither. */
  view?: { turn: 0 | 1 | 2 | 3; mirror: boolean }
  /** Crop by hand: the window in the turned picture's pixels (even), scaled to fill the frame. */
  cropPx?: { x: number; y: number; w: number; h: number }
  /**
   * A fill that follows a face: its offset along the free axis in scaled pixels by clip frame (`t` = clip frame, `gain`
   * = offset), read with `followOffset`.
   */
  follow?: { axis: 'x' | 'y'; line: PlanLine }
  transitionIn?: { kind: TransitionKind; frames: number }
  /** Absent when the clip is ungraded. */
  grade?: PlanGrade
  /**
   * A retimed clip's constant-speed segments (`timing.ts`); absent = the linear mapping from `srcInSec`. `fileSec` is the
   * file's time at the segment's start, `rate` file seconds per output second (0 = hold one frame).
   */
  segments?: PlanSegment[]
  /** -1: a reversed clip read from its source, backwards (the preview's stand-in until its made file exists). */
  dir?: -1
  /** Clip frames before this window (`windowPlan` of a retimed clip). */
  skipFrames?: number
}

export interface PlanSegment { startFrame: number; frames: number; fileSec: number; rate: number }

/** A clip's grade as both renderers read it (spec §4.1): its colour table, and the filters around it (`Spatial`). */
export interface PlanGrade extends Spatial {
  /** `gradeTableKey`: same key, same colour table; '' when the grade changes no colour (no table at all). */
  tableKey: string
  tableSize: 33 | 256
  grade: ClipGrade
  /** The picture in output pixels: what the grade, the filters and the vignette run on (bars are never graded). */
  box: { w: number; h: number }
}

export interface PlanAudio {
  clipId: string
  assetPath: string
  startFrame: number
  frames: number
  srcInSec: number
  volume: number
  fadeInSec: number
  fadeOutSec: number
  /** A video clip's own sound (or its detached sound) crossfades with its picture's transition; else 0. */
  crossfadeInFrames: number
  /** What the sound is ('clip' = a video clip's own sound), for hiss and hum and for ducking. */
  role: 'clip' | AudioRole
  /** The volume line (`sound.ts`); [] = `volume` throughout. */
  line: PlanLine
  /** The video clip whose transitions this sound fades with: its own clip, or the clip a detached sound follows. */
  pictureId?: string
  /** The file plays at this speed (the pitch follows): a stand-in's rate. Absent: 1. */
  rate?: number
  /** The preview's stand-in for a retimed clip's sound not made yet (part 7, D9): never in an export. */
  standIn?: true
}

export interface RenderPlan {
  /** The project (the preview reads its imported LUTs through it). */
  projectId?: string
  width: number
  height: number
  fps: number
  durationFrames: number
  video: PlanVideo[]
  audio: PlanAudio[]
  /** Names of clips whose file is missing. An export refuses while this is not empty. */
  missing: string[]
  /** Made files that are not ready yet, in plain words: the preview shows a stand-in and the "≈" mark lists them. */
  pending: string[]
  /** The whole video's sound (spec §4.7): even loudness target in LUFS (null = off), remove hiss and hum. */
  sound: { loudnessLufs: number | null; denoise: boolean }
  /** Titles over the picture, in time order (spec §4.3); absent = none. */
  titles?: PlanTitle[]
}

/** A title in output frames; its fades are frames too (the export's `fade` and the preview read `titleAlpha`). */
export interface PlanTitle {
  clipId: string
  spec: TitleSpec
  startFrame: number
  frames: number
  fadeInFrames: number
  fadeOutFrames: number
}

/**
 * A title's opacity at an output frame: ffmpeg's `fade` (time-based, evaluated at each frame's start) for the fade in
 * times the fade out, 0 outside the title. The export applies the same two fades; the preview multiplies by this.
 */
export function titleAlpha(t: PlanTitle, frame: number): number {
  const n = frame - t.startFrame
  if (n < 0 || n >= t.frames) return 0
  const fin = t.fadeInFrames > 0 ? Math.min(1, n / t.fadeInFrames) : 1
  const outStart = t.frames - t.fadeOutFrames
  const fout = t.fadeOutFrames > 0 ? Math.min(1, Math.max(0, 1 - (n - outStart) / t.fadeOutFrames)) : 1
  return fin * fout
}

const displayName = (a: MovieAsset | undefined) => (a?.filename ?? 'Unknown clip').replace(/\.[^.]+$/, '')

/** `derived`: the made files that are ready (spec §4.6); a missing one plays a stand-in and is named in `pending`. */
export function buildPlan(p: MovieProject, size?: { width: number; height: number; fps: number }, derived: DerivedFiles = {}): RenderPlan {
  const { width, height, fps } = size ?? p.settings
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  const missing: string[] = []
  const pending: string[] = []
  const wait = (line: string) => { if (!pending.includes(line)) pending.push(line) }
  const usable = (c: MovieClip): MovieAsset | null => {
    const a = assets.get(c.assetId)
    if (a && !a.offline && a.path) return a
    const name = displayName(a)
    if (!missing.includes(name)) missing.push(name)
    return null
  }

  const vt = videoTrack(p)
  const video: PlanVideo[] = []
  const audio: PlanAudio[] = []
  const tFramesOf = new Map<string, number>()
  // Frames accumulate clip by clip, so an fps override can never open a gap or a stray overlap at a joint.
  let endFrame = 0
  for (const c of vt.clips) {
    const a = usable(c)
    const retimed = a?.kind === 'video' && isRetimed(c)
    const needs = a ? clipNeeds(c, a, fps) : { picture: null, sound: null }
    const made = needs.picture ? derived[specKey(needs.picture)] : undefined
    if (needs.picture && !made) for (const line of pendingLines(needs.picture, derived)) wait(line)
    // A made picture keeps the source's timeline, except a reversed one, which starts at playback position 0.
    const fromPlayback = !!made && chainHas(needs.picture!, 'reverse')
    // A Smooth copy of only some seconds starts at its window.
    const offset = made && needs.picture?.kind === 'dense' ? needs.picture.window?.inSec ?? 0 : 0
    const frames = Math.max(1, Math.round(clipLength(c, fps) * fps))
    const tFrames = c.transitionIn ? Math.min(Math.round(c.transitionIn.durationSec * fps), frames - 1) : 0
    const startFrame = video.length === 0 ? 0 : endFrame - tFrames
    video.push({
      clipId: c.id,
      assetPath: made ?? a?.path ?? '',
      kind: a?.kind === 'image' ? 'image' : 'video',
      name: displayName(assets.get(c.assetId)),
      startFrame,
      frames,
      srcInSec: c.inSec,
      ...framing(c, a?.width ?? width, a?.height ?? height, width, height, fps),
      ...(c.grade && !isNeutralGrade(c.grade) ? { grade: planGrade(c.grade, turned(c, a?.width ?? width, a?.height ?? height), c.frame?.mode ?? 'fit', width, height) } : {}),
      ...(tFrames > 0 && c.transitionIn ? { transitionIn: { kind: c.transitionIn.kind, frames: tFrames } } : {}),
      ...(retimed ? timing(c, fps, fromPlayback, offset) : {}),
    })
    endFrame = startFrame + frames
    tFramesOf.set(c.id, tFrames)
    // A retimed clip's sound is a made file (spec §4.4) of exactly its length; until it exists the clip plays silent.
    const madeSound = needs.sound && !vt.muted ? derived[specKey(needs.sound)] : undefined
    if (needs.sound && !vt.muted && !madeSound) wait('The sound of a speed change is being made')
    // Meanwhile a constant-speed, forward clip without freezes plays its own sound at its speed (the pitch follows), so
    // it is not silent while its file is made; others stay silent. The export waits for the made file.
    const s = c.speed
    if (needs.sound && !vt.muted && !madeSound && a?.kind === 'video' && s && !s.curve && !s.reverse && !c.freezes?.length) {
      audio.push({
        clipId: c.id, assetPath: a.path, startFrame, frames, srcInSec: c.inSec, volume: c.volume,
        fadeInSec: c.fadeInSec ?? 0, fadeOutSec: c.fadeOutSec ?? 0, crossfadeInFrames: tFrames,
        role: 'clip', line: [], pictureId: c.id, rate: s.rate, standIn: true,
      })
    }
    if (madeSound) {
      audio.push({
        clipId: c.id, assetPath: madeSound, startFrame, frames, srcInSec: 0, volume: c.volume,
        fadeInSec: c.fadeInSec ?? 0, fadeOutSec: c.fadeOutSec ?? 0, crossfadeInFrames: tFrames,
        role: 'clip', line: retimedLine(c, fps, frames / fps), pictureId: c.id,
      })
    }
    if (a && a.kind === 'video' && a.hasAudio && !c.muted && !c.detached && !vt.muted && !retimed) {
      audio.push({
        clipId: c.id, assetPath: a.path, startFrame, frames, srcInSec: c.inSec, volume: c.volume,
        fadeInSec: c.fadeInSec ?? 0, fadeOutSec: c.fadeOutSec ?? 0, crossfadeInFrames: tFrames,
        role: 'clip', line: planLine(c.volumePoints, c.inSec, frames / fps), pictureId: c.id,
      })
    }
  }

  for (const t of p.tracks) {
    if (t.kind !== 'audio' || t.muted) continue
    for (const c of t.clips) {
      const a = usable(c)
      if (!a || c.muted || (a.kind === 'video' && !a.hasAudio) || a.kind === 'image') continue
      const frames = Math.max(1, Math.round(clipLength(c, fps) * fps))
      // A detached sound fades with its picture's transitions, as it did before it was detached.
      const picture = t.role === 'clip-sound' && c.linkedTo && tFramesOf.has(c.linkedTo) ? c.linkedTo : undefined
      audio.push({
        clipId: c.id, assetPath: a.path, startFrame: Math.round(c.startSec * fps),
        frames, srcInSec: c.inSec, volume: c.volume,
        fadeInSec: c.fadeInSec ?? 0, fadeOutSec: c.fadeOutSec ?? 0, crossfadeInFrames: picture ? tFramesOf.get(picture)! : 0,
        role: t.role ?? 'music', line: planLine(c.volumePoints, c.inSec, frames / fps), ...(picture ? { pictureId: picture } : {}),
      })
    }
  }

  const durationFrames = Math.max(endFrame, ...audio.map((x) => x.startFrame + x.frames), 0)
  const sound = { loudnessLufs: p.sound?.loudness ? LOUDNESS_LUFS[p.sound.loudness] : null, denoise: !!p.sound?.denoise }
  // Titles over the picture, cut at the video's end; none from a hidden text track.
  const titles: PlanTitle[] = []
  for (const t of p.tracks) {
    if (t.kind !== 'text' || t.hidden) continue
    for (const c of t.clips) {
      if (!c.title) continue
      const startFrame = Math.round(c.startSec * fps)
      const frames = Math.min(Math.round((c.outSec - c.inSec) * fps), endFrame - startFrame)
      if (frames <= 0) continue
      titles.push({
        clipId: c.id, spec: c.title, startFrame, frames,
        fadeInFrames: Math.min(frames, Math.round((c.fadeInSec ?? 0) * fps)), fadeOutFrames: Math.min(frames, Math.round((c.fadeOutSec ?? 0) * fps)),
      })
    }
  }
  titles.sort((a, b) => a.startFrame - b.startFrame)
  return { projectId: p.id, width, height, fps, durationFrames, video, audio, missing, pending, sound, titles }
}

/**
 * A retimed clip's segments in its file's time: playback positions in a made reversed file, else source time (a
 * reversed clip not made yet is read backwards).
 */
function timing(c: MovieClip, fps: number, fromPlayback: boolean, offset = 0): Pick<PlanVideo, 'segments' | 'dir'> {
  const segments = clipSegments(c, fps).map((s) => ({ startFrame: s.startFrame, frames: s.frames, fileSec: fromPlayback ? s.u0 : playbackToMedia(c, s.u0) - offset, rate: s.rate }))
  return { segments, ...(c.speed?.reverse && !fromPlayback ? { dir: -1 as const } : {}) }
}

const chainHas = (spec: DeriveSpec, kind: DeriveSpec['kind']): boolean =>
  spec.kind === kind || (spec.kind !== 'sound' && !('path' in spec.input) && chainHas(spec.input, kind))

const PENDING: Record<string, string> = {
  stabilise: 'Stabilise is being made', reverse: 'Play backwards is being made',
  blend: 'Blended slow motion is being made', rife: 'Smooth slow motion is being made',
}

/** What a picture chain still waits for, input first. */
function pendingLines(spec: DeriveSpec, derived: DerivedFiles): string[] {
  if (spec.kind === 'sound' || derived[specKey(spec)]) return []
  const own = PENDING[spec.kind === 'dense' ? spec.how : spec.kind]
  return [...('path' in spec.input ? [] : pendingLines(spec.input, derived)), own]
}

/** A retimed clip's volume line in its output's seconds (points outside the trim go on at the speed of that edge). */
function retimedLine(c: MovieClip, fps: number, lenSec: number): PlanLine {
  const L = mediaLength(c)
  const at = (m: number) => {
    const t = mediaToOutput(c, m, fps)
    if (t !== null) return t
    const u = c.speed?.reverse ? c.outSec - m : m - c.inSec
    return u < 0 ? u / rateAt(c, 0) : lenSec + (u - L) / rateAt(c, 1)
  }
  const points = c.volumePoints?.map((v) => ({ ...v, atSec: at(v.atSec) })).sort((x, y) => x.atSec - y.atSec)
  return planLine(points, 0, lenSec)
}

/**
 * The file time whose frame output frame `k` of the clip shows: the last frame that starts at or before it (ffmpeg's
 * `fps`, round = near). Linear: (k + 1/2) frames in. In a segment: (j + 1/2) frames at its rate. A hold: its frame.
 */
export function pickTime(v: PlanVideo, k: number, fps: number): number {
  if (!v.segments) return v.srcInSec + (k + 0.5) / fps - 1e-6
  const f = k + (v.skipFrames ?? 0)
  const s = v.segments.find((x) => f < x.startFrame + x.frames) ?? v.segments[v.segments.length - 1]
  if (s.rate === 0) return s.fileSec + 0.001
  return s.fileSec + (v.dir ?? 1) * ((f - s.startFrame + 0.5) / fps - TIE_SEC) * s.rate
}

/** A frame exactly between two output frames goes to the later one; the export nudges by the same (`TIE_US`). */
const TIE_SEC = 50e-6

/** The picture's size after the user's turn. */
const turned = (c: MovieClip, sw: number, sh: number) => ((c.frame?.turn ?? 0) % 2 ? { w: sh, h: sw } : { w: sw, h: sh })
const even = (n: number) => Math.max(2, Math.round(n) & ~1)

/**
 * How a clip sits in the frame (spec §4.5): its size after the user's turn, the turn and mirror, a hand crop in pixels
 * (even, inside the picture), and a followed fill's offset line: the face path (media time, upright source fractions)
 * sampled every 4 clip frames through the clip's speed, turned and mirrored as the picture is.
 */
function framing(c: MovieClip, sw: number, sh: number, W: number, H: number, fps: number): Pick<PlanVideo, 'srcWidth' | 'srcHeight' | 'frame' | 'view' | 'cropPx' | 'follow'> {
  const f = c.frame
  const { w, h } = turned(c, sw, sh)
  const out: Pick<PlanVideo, 'srcWidth' | 'srcHeight' | 'frame' | 'view' | 'cropPx' | 'follow'> = { srcWidth: w, srcHeight: h, frame: f?.mode ?? 'fit' }
  if (f?.turn || f?.mirror) out.view = { turn: f.turn ?? 0, mirror: !!f.mirror }
  if (f?.mode === 'crop' && f.crop) {
    const cw = Math.min(even(f.crop.w * w), w & ~1)
    const ch = Math.min(even(f.crop.h * h), h & ~1)
    out.cropPx = { x: Math.min(Math.round(f.crop.x * w) & ~1, (w - cw) & ~1), y: Math.min(Math.round(f.crop.y * h) & ~1, (h - ch) & ~1), w: cw, h: ch }
  }
  const path = f?.mode === 'fill' ? f.followFace?.path : undefined
  if (path?.length) {
    const box = frameBox('fill', w, h, W, H)
    const axis = box.dw > W ? 'x' : 'y'
    const frames = Math.max(1, Math.round(clipLength(c, fps) * fps))
    const at = (m: number) => {
      const i = path.findIndex((p) => p.atSec >= m)
      if (i <= 0) return i === 0 ? path[0] : path[path.length - 1]
      const a = path[i - 1], b = path[i]
      const k = (m - a.atSec) / (b.atSec - a.atSec || 1)
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }
    }
    const ns: number[] = []
    for (let n = 0; n < frames - 1; n += 4) ns.push(n)
    ns.push(frames - 1)
    const line: PlanLine = []
    for (const n of ns) {
      let { x, y } = at(outputToMedia(c, n / fps, fps))
      const t = f?.turn ?? 0
      if (t === 1) [x, y] = [1 - y, x]
      else if (t === 2) [x, y] = [1 - x, 1 - y]
      else if (t === 3) [x, y] = [y, 1 - x]
      if (f?.mirror) x = 1 - x
      line.push({ t: n, gain: axis === 'x' ? x * box.dw - W / 2 : y * box.dh - H / 2 })
    }
    out.follow = { axis, line }
  }
  return out
}

/**
 * Where clip frame `n`'s picture lands in the frame: the fit or fill box (`frameBox`), the whole frame for a hand crop,
 * a fill moved along its free axis to follow a face. Both the preview and the grade read this.
 */
export function pictureBox(v: PlanVideo, n: number, W: number, H: number): FrameBox {
  if (v.frame === 'crop') return { dw: W, dh: H, ox: 0, oy: 0 }
  const b = frameBox(v.frame, v.srcWidth, v.srcHeight, W, H)
  if (!v.follow) return b
  return v.follow.axis === 'x' ? { ...b, ox: -followOffset(v.follow, n, b.dw, W) } : { ...b, oy: -followOffset(v.follow, n, b.dh, H) }
}

function planGrade(grade: ClipGrade, src: { w: number; h: number }, mode: 'fit' | 'fill' | 'crop', W: number, H: number): PlanGrade {
  const b = frameBox(mode === 'fit' ? 'fit' : 'fill', src.w, src.h, W, H)
  const box = mode === 'fit' ? { w: b.dw, h: b.dh } : { w: W, h: H }
  return { tableKey: gradeTableKey(grade), tableSize: gradeTableSize(grade), grade, box, ...spatialOf(grade, box) }
}

/**
 * The plan cut to output frames [from, to] and moved to start at 0 (Check this frame renders only that stretch). A
 * transition is kept when its clip starts inside the window; the window's first clip never has one. No sound.
 */
export function windowPlan(plan: RenderPlan, from: number, to: number): RenderPlan {
  const end = to + 1
  const video = plan.video.filter((v) => v.startFrame < end && v.startFrame + v.frames > from).map((v, i): PlanVideo => {
    const s = Math.max(v.startFrame, from)
    const e = Math.min(v.startFrame + v.frames, end)
    const { transitionIn, ...rest } = v
    const keep = i > 0 && transitionIn && v.startFrame >= from
    const skip = v.segments ? { skipFrames: (v.skipFrames ?? 0) + s - v.startFrame } : {}
    // The window's first frame is clip frame 0 for the export's crop expression: the follow line moves with it.
    const follow = v.follow ? { follow: { ...v.follow, line: v.follow.line.map((p) => ({ t: p.t - (s - v.startFrame), gain: p.gain })) } } : {}
    return { ...rest, startFrame: s - from, frames: e - s, srcInSec: v.srcInSec + (s - v.startFrame) / plan.fps, ...skip, ...follow, ...(keep ? { transitionIn } : {}) }
  })
  const titles = plan.titles?.filter((t) => t.startFrame < end && t.startFrame + t.frames > from).map((t) => ({ ...t, startFrame: t.startFrame - from }))
  return { ...plan, durationFrames: end - from, video, audio: [], ...(plan.titles ? { titles } : {}) }
}

/**
 * A sound clip's fades in seconds: the user's, stretched to the picture's transitions so a clip's own sound crossfades
 * with its neighbour's (linear, like ffmpeg's default `afade`). The export and the preview both read this.
 */
export function audioFades(plan: RenderPlan, a: PlanAudio): { inSec: number; outSec: number } {
  const i = a.pictureId ? plan.video.findIndex((v) => v.clipId === a.pictureId) : -1
  const next = i >= 0 ? plan.video[i + 1] : undefined
  return {
    inSec: Math.max(a.fadeInSec, a.crossfadeInFrames / plan.fps),
    outSec: Math.max(a.fadeOutSec, (next?.transitionIn?.frames ?? 0) / plan.fps),
  }
}

/** `pickSec`: the file time to show (`pickTime`). */
type Layer = { v: PlanVideo; pickSec: number }

/** The picture at an output frame: one clip, or inside a transition the outgoing clip (a) and the incoming one (b). */
/** The mix an export renders (every sound, its line and fades, Even loudness, hiss and hum), as a short name. */
export function soundSignature(p: MovieProject): string {
  const plan = buildPlan(p)
  return hash(JSON.stringify([plan.audio, plan.sound, plan.durationFrames]))
}

/**
 * What the meter shows from the last export: its reading while the mix is still the one it measured; nothing after an
 * edit, an undo past it, Even loudness turned off, or for a reading saved before signatures.
 */
export function shownLoudness(p: MovieProject): ProjectSound['measured'] {
  const m = p.sound?.measured
  return m?.signature && m.signature === soundSignature(p) ? m : undefined
}

export function layersAt(plan: RenderPlan, frame: number): { a: Layer | null; b?: Layer & { progress: number } } {
  const on = plan.video.filter((v) => frame >= v.startFrame && frame < v.startFrame + v.frames)
  const layer = (v: PlanVideo): Layer => ({ v, pickSec: pickTime(v, frame - v.startFrame, plan.fps) })
  if (on.length === 0) return { a: null }
  if (on.length === 1) return { a: layer(on[0]) }
  const [outgoing, incoming] = on
  const tFrames = incoming.transitionIn?.frames ?? 1
  return { a: layer(outgoing), b: { ...layer(incoming), progress: (frame - incoming.startFrame) / tFrames } }
}
