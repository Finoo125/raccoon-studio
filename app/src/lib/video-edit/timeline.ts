import type { AudioRole, ClipSpeed, MovieClip, MovieProject, MovieTrack, TitleSpec, Transition } from '@/types/movie'
import { DEFAULT_TITLE, TITLE_FADE_SEC, TITLE_SEC } from './title'
import { FREEZE_SEC, clipSegments, isRetimed, mediaLength, motionLength, outputToMedia, rateAt, splitSpeed, timelineFrames } from './timing'

export { mediaLength } from './timing'

/**
 * Timeline operations on a v2 project. The video track is gapless: its clips' array order is the timeline order, and
 * every start follows from the lengths and transitions before it (`relayoutVideo`). A transition overlaps its two
 * clips, so it shortens the video by its length. Text and detached-sound clips follow the video clip they are linked
 * to; music and voice clips stay where they are. Everything lands on the project's frame grid.
 *
 * Every operation is pure and returns a new project, or null when it changes nothing or is refused.
 */

export const MIN_CLIP_SEC = 0.05
/** The timeline's zoom in px per second: 1 fits a 25 minute film on a wide screen. */
export const clampZoom = (z: number): number => Math.min(400, Math.max(1, z))

export const snapToFrame = (sec: number, fps: number): number => Math.round(sec * fps) / fps
/** The shortest clip in whole frames that is still at least MIN_CLIP_SEC long. */
const minFrames = (fps: number) => Math.ceil(MIN_CLIP_SEC * fps - 1e-9)

/** A clip's length on the timeline: its trim, or for a retimed video clip its frames at this fps. */
export const clipLength = (c: MovieClip, fps: number): number => (isRetimed(c) ? timelineFrames(c, fps) / fps : c.outSec - c.inSec)

export function videoTrack(p: MovieProject): MovieTrack {
  const t = p.tracks.find((tr) => tr.kind === 'video')
  if (!t) throw new Error('A project needs a video track')
  return t
}

/** How long a clip's media is; Infinity for still pictures (and unknown assets), which can be any length. */
function mediaSec(p: MovieProject, assetId: string): number {
  const a = p.assets.find((x) => x.id === assetId)
  return !a || a.kind === 'image' ? Infinity : a.durationSec
}

interface Frames { inSec: number; outSec: number; lenF: number }

/**
 * A clip's trim and its length on the timeline in frames. A clip at its recorded speed has its trim on the frame grid;
 * a retimed one keeps its exact media trim (a split or a trim lands on the timeline's frame, which is a fraction of a
 * media frame at another speed) and its timeline length follows from its speed and freezes.
 */
function clipFrames(p: MovieProject, c: MovieClip, fps: number): Frames {
  const minF = minFrames(fps)
  const media = mediaSec(p, c.assetId)
  if (isRetimed(c)) {
    const outSec = Math.min(c.outSec, media)
    const inSec = Math.min(Math.max(0, c.inSec), outSec - 1e-3)
    return { inSec, outSec, lenF: timelineFrames({ ...c, inSec, outSec }, fps) }
  }
  const maxF = media === Infinity ? Infinity : Math.floor(media * fps + 1e-6)
  let inF = Math.max(0, Math.round(c.inSec * fps))
  let outF = Math.min(Math.round(c.outSec * fps), maxF)
  if (outF - inF < minF) inF = Math.max(0, outF - minF)
  if (outF - inF < minF) outF = inF + minF
  return { inSec: inF / fps, outSec: outF / fps, lenF: outF - inF }
}

/** The frames each joint asks for: the length asked (`wantSec`, kept while the layout shortens it) or the one it has. */
const requestedFrames = (clips: MovieClip[], fps: number): number[] => clips.map((c, i) => {
  const t = c.transitionIn
  return i > 0 && t && t.durationSec > 0 ? Math.round((t.wantSec ?? t.durationSec) * fps) : 0
})

/**
 * The frames the joint into clip i plays. Each clip keeps MIN_CLIP_SEC of its own picture and gives the rest (its
 * spare) to its two joints: each what it asked for when both fit, else shares in proportion to what they asked, so a
 * short fade beside a long one never halves the long one.
 */
function transitionCap(frames: Frames[], req: number[], i: number, minF: number): number {
  if (i === 0) return 0
  const share = (j: number, mine: number, other: number) => {
    const spare = Math.max(0, frames[j].lenF - minF)
    return mine + other <= spare ? mine : Math.floor((spare * mine) / (mine + other))
  }
  return Math.max(0, Math.min(req[i], share(i - 1, req[i], req[i - 1] ?? 0), share(i, req[i], req[i + 1] ?? 0)))
}

/**
 * A detached sound keeps its lead and tail around its picture (a J or L cut) and its sync: after the picture's edit it
 * plays the same media second the picture shows, as it did before. `was` is the picture before the edit, `now` after.
 */
function followPicture(p: MovieProject, s: MovieClip, was: MovieClip, now: MovieClip): MovieClip {
  const fps = p.settings.fps
  const head = was.startSec - s.startSec
  const tail = s.startSec + clipLength(s, fps) - (was.startSec + clipLength(was, fps))
  const offset = (s.startSec - s.inSec) - (was.startSec - was.inSec) // 0 while in sync
  let startSec = now.startSec - head
  let inSec = startSec - (now.startSec - now.inSec + offset)
  const under = Math.max(0, -inSec, -startSec) // it cannot play before its media or the timeline begins
  startSec += under
  inSec += under
  // Its media end: the picture's end plus the tail, in the sound's own media time (an offset sound, a replacement from
  // another file, does not share the picture's).
  const outSec = Math.max(inSec + minFrames(fps) / fps, Math.min(now.outSec + tail - offset, mediaSec(p, s.assetId)))
  const next = { ...s, startSec: snapToFrame(startSec, fps), inSec: snapToFrame(inSec, fps), outSec: snapToFrame(outSec, fps) }
  return next.startSec === s.startSec && next.inSec === s.inSec && next.outSec === s.outSec ? s : next
}

/**
 * Lay the video track out gaplessly; linked clips follow. `before` is the project as it was before the edit being laid
 * out (its video clips are what linked clips were placed against); a clip new to this edit is measured as given.
 */
export function relayoutVideo(p: MovieProject, before: MovieProject = p): MovieProject {
  const fps = p.settings.fps
  const minF = minFrames(fps)
  const vt = videoTrack(p)
  const clips = vt.clips
  const frames = clips.map((c) => clipFrames(p, c, fps))
  const req = requestedFrames(clips, fps)

  const laid: MovieClip[] = []
  let prevEndF = 0
  clips.forEach((c, i) => {
    const { inSec, outSec, lenF } = frames[i]
    const tF = req[i] > 0 ? transitionCap(frames, req, i, minF) : 0
    const startF = i === 0 ? 0 : prevEndF - tF
    const { transitionIn, ...rest } = c
    // A shortened transition keeps the length asked for, so it grows back when its clips do.
    const asked = transitionIn ? transitionIn.wantSec ?? transitionIn.durationSec : 0
    laid.push({
      ...rest,
      startSec: startF / fps,
      inSec,
      outSec,
      ...(tF > 0 && transitionIn
        ? { transitionIn: { kind: transitionIn.kind, durationSec: tF / fps, ...(tF < req[i] ? { wantSec: asked } : {}) } }
        : {}),
    })
    prevEndF = startF + lenF
  })

  const was = new Map(clips.map((c) => [c.id, c]))
  if (before !== p) for (const c of videoTrack(before).clips) if (was.has(c.id)) was.set(c.id, c)
  const now = new Map(laid.map((c) => [c.id, c]))
  const tracks = p.tracks.map((t): MovieTrack => {
    if (t === vt) return { ...t, clips: laid }
    const kept = t.clips
      .filter((c) => !c.linkedTo || now.has(c.linkedTo))
      .map((c) => {
        if (!c.linkedTo) return c
        const from = was.get(c.linkedTo)!
        const to = now.get(c.linkedTo)!
        if (t.kind === 'audio') return followPicture(p, c, from, to)
        const delta = to.startSec - from.startSec // text keeps its place in the picture
        return delta === 0 ? c : { ...c, startSec: Math.max(0, snapToFrame(c.startSec + delta, fps)) }
      })
      .sort((a, b) => a.startSec - b.startSec)
    return { ...t, clips: kept }
  })
  return { ...p, tracks }
}

/** Replace the video clips (in their new order) and lay them out again; null when nothing changed. */
export function editVideo(p: MovieProject, fn: (clips: MovieClip[]) => MovieClip[] | null): MovieProject | null {
  const vt = videoTrack(p)
  const next = fn(vt.clips)
  if (!next) return null
  const out = relayoutVideo({ ...p, tracks: p.tracks.map((t) => (t === vt ? { ...t, clips: next } : t)) }, p)
  return JSON.stringify(out.tracks) === JSON.stringify(p.tracks) ? null : out
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function withoutTransition(c: MovieClip): MovieClip {
  const copy = { ...c }
  delete copy.transitionIn
  return copy
}

/** `durations`: each asset's out; `ins` its in (none = 0). */
export function insertClips(p: MovieProject, assetIds: string[], atIndex: number, durations: Record<string, number>, ins: Record<string, number> = {}): MovieProject {
  const added: MovieClip[] = assetIds.map((assetId) => ({
    id: crypto.randomUUID(), assetId, startSec: 0, inSec: ins[assetId] ?? 0, outSec: durations[assetId], volume: 1,
  }))
  return editVideo(p, (clips) => {
    const at = clamp(atIndex, 0, clips.length)
    return [...clips.slice(0, at), ...added, ...clips.slice(at)]
  }) ?? p
}

export function moveClipToIndex(p: MovieProject, clipId: string, index: number): MovieProject | null {
  return editVideo(p, (clips) => {
    const from = clips.findIndex((c) => c.id === clipId)
    if (from < 0) return null
    const rest = clips.filter((c) => c.id !== clipId)
    const to = clamp(index, 0, rest.length)
    return [...rest.slice(0, to), clips[from], ...rest.slice(to)]
  })
}

/**
 * A timeline delta at a clip's edge as the trim it makes, clamped, and the timeline delta that fitted. A retimed clip's
 * timeline length is its media length times the mean of 1 / speed (a curve stretches over the trim), so media changes by
 * the delta over that mean; a reversed clip's timeline start is its media end.
 */
function edgeTrim(c: MovieClip, edge: 'start' | 'end', deltaSec: number, assetSec: number, minLen: number) {
  const rev = !!c.speed?.reverse
  const k = (isRetimed(c) ? mediaLength(c) / motionLength(c) : 1) * (rev ? -1 : 1)
  let { inSec, outSec } = c
  if ((edge === 'end') !== rev) {
    outSec = clamp(outSec + deltaSec * k, inSec + minLen, assetSec)
    return { inSec, outSec, applied: (outSec - c.outSec) / k }
  }
  inSec = clamp(inSec + deltaSec * k, 0, outSec - minLen)
  return { inSec, outSec, applied: (inSec - c.inSec) / k }
}

/** Ripple trim: the clip's start stays, its length changes, and everything after it moves. */
export function trimEdge(p: MovieProject, clipId: string, edge: 'start' | 'end', deltaSec: number, assetSec: number): MovieProject | null {
  const fps = p.settings.fps
  const minLen = minFrames(fps) / fps
  return editVideo(p, (clips) => {
    const c = clips.find((x) => x.id === clipId)
    if (!c) return null
    let { inSec, outSec } = c
    if (assetSec === Infinity) {
      outSec = inSec + Math.max(minLen, clipLength(c, fps) + (edge === 'end' ? deltaSec : -deltaSec))
    } else {
      ({ inSec, outSec } = edgeTrim(c, edge, deltaSec, assetSec, minLen))
    }
    return clips.map((x) => (x.id === clipId ? { ...x, inSec, outSec } : x))
  })
}

/** Move the cut between a clip and the next one: one gets longer by what the other loses. */
export function rollCut(p: MovieProject, leftClipId: string, deltaSec: number, assetSecOf: (assetId: string) => number): MovieProject | null {
  const minLen = minFrames(p.settings.fps) / p.settings.fps
  return editVideo(p, (clips) => {
    const i = clips.findIndex((c) => c.id === leftClipId)
    const left = clips[i]
    const right = clips[i + 1]
    if (!left || !right) return null
    const trim = (c: MovieClip, edge: 'start' | 'end', d: number) => edgeTrim(c, edge, d, assetSecOf(c.assetId), minLen)
    const fits = Math.min(Math.abs(trim(left, 'end', deltaSec).applied), Math.abs(trim(right, 'start', deltaSec).applied))
    const d = Math.sign(deltaSec) * fits
    const l = trim(left, 'end', d), r = trim(right, 'start', d)
    return clips.map((c) => (c === left ? { ...c, inSec: l.inSec, outSec: l.outSec } : c === right ? { ...c, inSec: r.inSec, outSec: r.outSec } : c))
  })
}

/** Slip: show a different part of the media in the same slot. */
export function slipClip(p: MovieProject, clipId: string, deltaSec: number, assetSec: number): MovieProject | null {
  if (assetSec === Infinity) return null
  return editVideo(p, (clips) => {
    const c = clips.find((x) => x.id === clipId)
    if (!c) return null
    // A retimed clip slips by media at its starting speed; a reversed one the other way.
    const d = clamp(deltaSec * rateAt(c, 0) * (c.speed?.reverse ? -1 : 1), -c.inSec, assetSec - c.outSec)
    return clips.map((x) => (x.id === clipId ? { ...x, inSec: x.inSec + d, outSec: x.outSec + d } : x))
  })
}

/**
 * Split the video clip under the playhead (and any other selected clip under it). The playhead must sit in the clip's
 * own picture, not inside a transition. The right half starts with a plain cut.
 */
export function splitAt(p: MovieProject, timelineSec: number, newId: () => string, onlyClipIds?: string[]): MovieProject | null {
  const fps = p.settings.fps
  const minF = minFrames(fps)
  const f = Math.round(timelineSec * fps)
  const wanted = (id: string) => !onlyClipIds || onlyClipIds.includes(id)
  let changed = false

  const vt = videoTrack(p)
  const vclips = vt.clips
  const splitVideo: MovieClip[] = []
  let split: { id: string; rightId: string } | null = null
  vclips.forEach((c, i) => {
    const startF = Math.round(c.startSec * fps)
    const endF = startF + Math.round(clipLength(c, fps) * fps)
    const inT = Math.round((c.transitionIn?.durationSec ?? 0) * fps)
    const outT = Math.round((vclips[i + 1]?.transitionIn?.durationSec ?? 0) * fps)
    // A retimed clip splits at the exact media under the playhead, never inside a freeze, and both halves keep media.
    const retimedCut = isRetimed(c) && !clipSegments(c, fps).some((s) => s.rate === 0 && f - startF >= s.startFrame && f - startF < s.startFrame + s.frames)
      ? outputToMedia(c, (f - startF) / fps, fps) : null
    const retimedOk = !isRetimed(c) || (retimedCut !== null && retimedCut > c.inSec + 1e-6 && retimedCut < c.outSec - 1e-6)
    if (!changed && wanted(c.id) && retimedOk && f >= startF + inT + minF && f <= endF - outT - minF) {
      const rightId = newId()
      split = { id: c.id, rightId }
      if (retimedCut !== null) {
        splitVideo.push(...splitRetimed(c, rightId, f / fps, retimedCut))
      } else {
        const cut = c.inSec + (f - startF) / fps
        splitVideo.push({ ...c, outSec: cut }, { ...withoutTransition(c), id: rightId, startSec: f / fps, inSec: cut })
      }
      changed = true
    } else {
      splitVideo.push(c)
    }
  })

  const tracks = p.tracks.map((t): MovieTrack => {
    if (t === vt) return { ...t, clips: splitVideo }
    const clips = t.clips.flatMap((c): MovieClip[] => {
      const startF = Math.round(c.startSec * fps)
      const endF = startF + Math.round(clipLength(c, fps) * fps)
      const own = split as { id: string; rightId: string } | null
      // A title after the cut belongs to the right half (it follows the clip under its start).
      if (own && c.linkedTo === own.id && t.kind !== 'audio') return f <= startF ? [{ ...c, linkedTo: own.rightId }] : [c]
      if (own && c.linkedTo === own.id && t.kind === 'audio') {
        // The split clip's own sound: the part after the cut belongs to the right half.
        if (f <= startF) return [{ ...c, linkedTo: own.rightId }]
        if (f >= endF) return [c]
        const cut = c.inSec + (f - startF) / fps
        return [{ ...c, outSec: cut }, { ...c, id: newId(), startSec: f / fps, inSec: cut, linkedTo: own.rightId }]
      }
      if (!onlyClipIds?.includes(c.id) || f < startF + minF || f > endF - minF) return [c]
      changed = true
      const cut = c.inSec + (f - startF) / fps
      return [{ ...c, outSec: cut }, { ...c, id: newId(), startSec: f / fps, inSec: cut }]
    })
    return { ...t, clips }
  })
  return changed ? relayoutVideo({ ...p, tracks }) : null
}

/** A clip's speed and freezes, or none (an empty list and the speed as recorded are not stored). */
function withTiming(c: MovieClip, speed: ClipSpeed | undefined, freezes: MovieClip['freezes']): MovieClip {
  const { speed: _s, freezes: _f, ...rest } = c // eslint-disable-line @typescript-eslint/no-unused-vars
  const neutral = !speed || (speed.rate === 1 && !speed.curve && !speed.reverse)
  return { ...rest, ...(neutral ? {} : { speed }), ...(freezes?.length ? { freezes } : {}) }
}

/**
 * A retimed clip cut at the media time under the playhead: each half its media, its part of the speed curve and the
 * freezes it holds. A reversed clip shows its later media first, so its left half takes the media after the cut.
 */
function splitRetimed(c: MovieClip, rightId: string, startSec: number, cut: number): [MovieClip, MovieClip] {
  const rev = !!c.speed?.reverse
  const [ls, rs] = splitSpeed(c, (rev ? c.outSec - cut : cut - c.inSec) / mediaLength(c))
  const leftHolds = (atSec: number) => (rev ? atSec >= cut : atSec < cut)
  const lf = c.freezes?.filter((z) => leftHolds(z.atSec))
  const rf = c.freezes?.filter((z) => !leftHolds(z.atSec))
  const left = withTiming(rev ? { ...c, inSec: cut } : { ...c, outSec: cut }, ls, lf)
  const right = withTiming({ ...withoutTransition(c), id: rightId, startSec, ...(rev ? { outSec: cut } : { inSec: cut }) }, rs, rf)
  return [left, right]
}

const videoClipOf = (p: MovieProject, clipId: string) => {
  const c = videoTrack(p).clips.find((x) => x.id === clipId)
  const a = c && p.assets.find((x) => x.id === c.assetId)
  return c && a?.kind === 'video' ? c : null
}

/**
 * Set a video clip's speed (null or the speed as recorded removes it). Refused for pictures, and while the clip's sound
 * is detached or replaced: that sound keeps sync in media time (`followPicture`), which a speed would break.
 */
export function setSpeed(p: MovieProject, clipId: string, speed: ClipSpeed | null): MovieProject | null {
  const c = videoClipOf(p, clipId)
  if (!c || c.detached) return null
  return editVideo(p, (clips) => clips.map((x) => (x.id === clipId ? withTiming(x, speed ?? undefined, x.freezes) : x)))
}

/** Freeze the frame at a media time for FREEZE_SEC (it must be one of the clip's own frames). */
export function addFreeze(p: MovieProject, clipId: string, mediaSec: number): MovieProject | null {
  const c = videoClipOf(p, clipId)
  // The trim's end itself is no frame of the clip (a slow clip's last frame on screen, a reversed clip's first, snap
  // to it): its last frame is the one before.
  const fps = p.settings.fps
  const snapped = snapToFrame(mediaSec, fps)
  const at = c && snapped >= c.outSec - 1e-9 ? Math.ceil((c.outSec - 1e-9) * fps - 1) / fps : snapped
  if (!c || c.detached || at < c.inSec || at >= c.outSec - 1e-9 || c.freezes?.some((z) => Math.abs(z.atSec - at) < 1e-9)) return null
  const freezes = [...(c.freezes ?? []), { atSec: at, durationSec: FREEZE_SEC }].sort((a, b) => a.atSec - b.atSec)
  return editVideo(p, (clips) => clips.map((x) => (x.id === clipId ? withTiming(x, x.speed, freezes) : x)))
}

/** The freeze length field's text as seconds; null for an emptied or unreadable field (it then changes nothing). */
export function freezeLengthFrom(text: string): number | null {
  const sec = text.trim() === '' ? NaN : Number(text)
  return Number.isFinite(sec) ? sec : null
}

/** A freeze's length, 0.5–10 s on the frame grid (part 7; a freeze is FREEZE_SEC when made). */
export function setFreezeLength(p: MovieProject, clipId: string, index: number, sec: number): MovieProject | null {
  const c = videoClipOf(p, clipId)
  if (!c?.freezes?.[index] || !Number.isFinite(sec)) return null
  const durationSec = snapToFrame(Math.min(10, Math.max(0.5, sec)), p.settings.fps)
  const freezes = c.freezes.map((f, i) => (i === index ? { ...f, durationSec } : f))
  return editVideo(p, (clips) => clips.map((x) => (x.id === clipId ? withTiming(x, x.speed, freezes) : x)))
}

export function removeFreeze(p: MovieProject, clipId: string, index: number): MovieProject | null {
  const c = videoClipOf(p, clipId)
  if (!c?.freezes?.[index]) return null
  const freezes = c.freezes.filter((_, i) => i !== index)
  return editVideo(p, (clips) => clips.map((x) => (x.id === clipId ? withTiming(x, x.speed, freezes) : x)))
}

/** A copy of a video clip right after it (same media, trim and look); its linked clips are copied onto the copy. */
export function duplicateClip(p: MovieProject, clipId: string, newId: () => string): MovieProject | null {
  const vt = videoTrack(p)
  const i = vt.clips.findIndex((c) => c.id === clipId)
  if (i < 0) return null
  const copy: MovieClip = { ...withoutTransition(vt.clips[i]), id: newId() }
  return relayoutVideo({
    ...p,
    tracks: p.tracks.map((t) => (t === vt
      ? { ...t, clips: [...t.clips.slice(0, i + 1), copy, ...t.clips.slice(i + 1)] }
      : { ...t, clips: [...t.clips, ...t.clips.filter((c) => c.linkedTo === clipId).map((c) => ({ ...c, id: newId(), linkedTo: copy.id }))] })),
  })
}

/** Delete clips; on the video track the gap closes (text and detached sound linked to a deleted clip go with it). */
export function rippleDelete(p: MovieProject, clipIds: string[]): MovieProject | null {
  const ids = new Set(clipIds)
  const before = p.tracks.reduce((n, t) => n + t.clips.length, 0)
  const tracks = p.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => !ids.has(c.id)) }))
  const out = relayoutVideo({ ...p, tracks })
  return out.tracks.reduce((n, t) => n + t.clips.length, 0) === before ? null : out
}

export function setTransition(p: MovieProject, clipId: string, t: Transition | null): MovieProject | null {
  const vclips = videoTrack(p).clips
  if (vclips.findIndex((c) => c.id === clipId) <= 0) return null
  return editVideo(p, (clips) => clips.map((c) => {
    if (c.id !== clipId) return c
    return t ? { ...c, transitionIn: t } : withoutTransition(c)
  })) ?? p
}

export function setTransitionEverywhere(p: MovieProject, t: Transition | null): MovieProject {
  return editVideo(p, (clips) => clips.map((c, i) => (t && i > 0 ? { ...c, transitionIn: t } : withoutTransition(c)))) ?? p
}

/** The longest transition the joint into this clip can take, in seconds (0 for the first clip). */
export function maxTransitionSec(p: MovieProject, clipId: string): number {
  const fps = p.settings.fps
  const clips = videoTrack(p).clips
  const i = clips.findIndex((c) => c.id === clipId)
  if (i <= 0) return 0
  const frames = clips.map((c) => clipFrames(p, c, fps))
  // What each neighbour can give once its other joint has the frames it plays now; at least half its spare, which the
  // layout then shares in proportion (so a long fade beside never offers a maximum of 0).
  const plays = (j: number) => Math.round((clips[j]?.transitionIn?.durationSec ?? 0) * fps)
  const spare = (j: number) => frames[j].lenF - minFrames(fps)
  const room = (j: number, other: number) => Math.max(spare(j) - other, Math.floor(spare(j) / 2))
  return Math.max(0, Math.min(room(i - 1, i - 1 > 0 ? plays(i - 1) : 0), room(i, plays(i + 1)))) / fps
}

const ROLE_ORDER: AudioRole[] = ['clip-sound', 'music', 'voice']

/**
 * The sound track of a role, made if the project has none: after the video track, Clip sound first, then Music, then
 * Voice. Returns the project unchanged when the track exists.
 */
export function withSoundTrack(p: MovieProject, role: AudioRole, newId: () => string): { project: MovieProject; trackId: string } {
  const have = p.tracks.find((t) => t.kind === 'audio' && t.role === role)
  if (have) return { project: p, trackId: have.id }
  const rank = (t: MovieTrack) => (t.kind === 'video' ? -1 : t.kind === 'audio' ? ROLE_ORDER.indexOf(t.role ?? 'music') : 99)
  const id = newId()
  const at = p.tracks.findIndex((t) => rank(t) > ROLE_ORDER.indexOf(role))
  const track: MovieTrack = { id, kind: 'audio', role, clips: [] }
  const tracks = at < 0 ? [...p.tracks, track] : [...p.tracks.slice(0, at), track, ...p.tracks.slice(at)]
  return { project: { ...p, tracks }, trackId: id }
}

/** Move a video clip's sound onto the clip-sound track, linked so it keeps moving with the clip. */
export function detachSound(p: MovieProject, clipId: string, newId: () => string): MovieProject | null {
  const vt = videoTrack(p)
  const c = vt.clips.find((x) => x.id === clipId)
  const asset = c && p.assets.find((a) => a.id === c.assetId)
  // A retimed clip's sound is made for its speed (spec §4.4); detached, it would lose that.
  if (!c || !asset || !asset.hasAudio || c.detached || isRetimed(c)) return null
  const { tracks } = withSoundTrack(p, 'clip-sound', newId).project
  const sound: MovieClip = {
    id: newId(), assetId: c.assetId, startSec: c.startSec, inSec: c.inSec, outSec: c.outSec, volume: c.volume,
    ...(c.fadeInSec ? { fadeInSec: c.fadeInSec } : {}), ...(c.fadeOutSec ? { fadeOutSec: c.fadeOutSec } : {}),
    ...(c.muted ? { muted: true } : {}), ...(c.volumePoints ? { volumePoints: c.volumePoints } : {}),
    linkedTo: c.id,
  }
  return {
    ...p,
    tracks: tracks.map((t) => {
      if (t === vt) return { ...t, clips: t.clips.map((x) => (x.id === clipId ? { ...x, detached: true } : x)) }
      if (t.kind === 'audio' && t.role === 'clip-sound') return { ...t, clips: [...t.clips, sound].sort((a, b) => a.startSec - b.startSec) }
      return t
    }),
  }
}

export type SoundSource = 'own' | 'file' | 'clip' | 'mic'

const hasSound = (p: MovieProject, assetId: string) => {
  const a = p.assets.find((x) => x.id === assetId)
  return !!a && !a.offline && (a.kind === 'audio' || (a.kind === 'video' && a.hasAudio))
}
const kindOfSound = (p: MovieProject, assetId: string): SoundSource => {
  const a = p.assets.find((x) => x.id === assetId)
  return a?.source === 'recorded' ? 'mic' : a?.kind === 'video' ? 'clip' : 'file'
}
const linkedSounds = (p: MovieProject, videoClipId: string) =>
  p.tracks.filter((t) => t.kind === 'audio' && t.role === 'clip-sound').flatMap((t) => t.clips).filter((c) => c.linkedTo === videoClipId)

/** The video clips whose sound another clip can use ("Sound of another clip"). */
export const soundClipsOf = (p: MovieProject): MovieClip[] => videoTrack(p).clips.filter((c) => hasSound(p, c.assetId))

/**
 * Where a clip's sound comes from (board "Sound"): a video clip's own sound (detached or not), a sound file, the sound
 * of another clip, or a recording. A video clip whose sound was replaced names the replacement. Null: no sound.
 */
export function soundSourceOf(p: MovieProject, clipId: string): SoundSource | null {
  const vc = videoTrack(p).clips.find((c) => c.id === clipId)
  if (vc) {
    const other = linkedSounds(p, vc.id).find((c) => c.assetId !== vc.assetId)
    return other ? kindOfSound(p, other.assetId) : hasSound(p, vc.assetId) ? 'own' : null
  }
  const c = p.tracks.flatMap((t) => (t.kind === 'audio' ? t.clips : [])).find((x) => x.id === clipId)
  if (!c) return null
  const picture = c.linkedTo ? videoTrack(p).clips.find((x) => x.id === c.linkedTo) : undefined
  return picture && picture.assetId === c.assetId ? 'own' : kindOfSound(p, c.assetId)
}

/**
 * Play another sound for a clip. A video clip's own sound gives way (`detached`) to a clip on the Clip sound track,
 * linked so it follows its picture, from `fromSec` into the new file (0, or where a take recorded for it lines up) and
 * cut to the clip's length (a shorter file leaves silence after it). A sound clip swaps its file in place; its volume
 * line, made for the old file, goes.
 */
export function replaceSound(p: MovieProject, clipId: string, assetId: string, newId: () => string, fromSec = 0): MovieProject | null {
  if (!hasSound(p, assetId)) return null
  const fps = p.settings.fps
  const media = mediaSec(p, assetId)
  const from = Math.min(Math.max(0, snapToFrame(fromSec, fps)), Math.max(0, media - 1 / fps))
  const vt = videoTrack(p)
  const vc = vt.clips.find((c) => c.id === clipId)
  if (vc && isRetimed(vc)) return null
  if (vc) {
    const { project, trackId } = withSoundTrack(p, 'clip-sound', newId)
    const sound: MovieClip = {
      id: newId(), assetId, startSec: vc.startSec, inSec: from, outSec: snapToFrame(Math.min(media, from + clipLength(vc, fps)), fps),
      volume: vc.volume, linkedTo: vc.id,
    }
    return {
      ...project,
      tracks: project.tracks.map((t) => {
        if (t.kind === 'video') return { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, detached: true } : c)) }
        const kept = t.clips.filter((c) => !(t.role === 'clip-sound' && c.linkedTo === clipId))
        return t.id === trackId ? { ...t, clips: [...kept, sound].sort((a, b) => a.startSec - b.startSec) } : { ...t, clips: kept }
      }),
    }
  }
  let changed = false
  const tracks = p.tracks.map((t) => (t.kind !== 'audio' ? t : {
    ...t,
    clips: t.clips.map((c) => {
      if (c.id !== clipId) return c
      changed = true
      const { volumePoints: _line, ...rest } = c // eslint-disable-line @typescript-eslint/no-unused-vars
      return { ...rest, assetId, inSec: from, outSec: snapToFrame(Math.min(media, from + clipLength(c, fps)), fps) }
    }),
  }))
  return changed ? { ...p, tracks } : null
}

/**
 * A video clip's own sound again: a replacement goes; a detached own sound stays (it is the clip's own). A clip left
 * detached with nothing linked (its detached sound was deleted) plays its own sound from its own track again.
 */
export function restoreOwnSound(p: MovieProject, videoClipId: string): MovieProject | null {
  const vc = videoTrack(p).clips.find((c) => c.id === videoClipId)
  if (!vc) return null
  const others = linkedSounds(p, vc.id).filter((c) => c.assetId !== vc.assetId)
  if (others.length === 0 && !(vc.detached && linkedSounds(p, vc.id).length === 0)) return null
  const ownDetached = linkedSounds(p, vc.id).some((c) => c.assetId === vc.assetId)
  const gone = new Set(others.map((c) => c.id))
  return {
    ...p,
    tracks: p.tracks.map((t) => {
      if (t.kind === 'video') {
        return { ...t, clips: t.clips.map((c) => { if (c.id !== vc.id || ownDetached) return c; const { detached: _d, ...rest } = c; return rest }) } // eslint-disable-line @typescript-eslint/no-unused-vars
      }
      return { ...t, clips: t.clips.filter((c) => !gone.has(c.id)) }
    }),
  }
}

/** "Fit to the video: cut at the end and fade out" — the clip ends at the video's last frame, fading out at least 1.5 s. */
export function fitToVideo(p: MovieProject, clipId: string): MovieProject | null {
  const fps = p.settings.fps
  const vclips = videoTrack(p).clips
  const last = vclips[vclips.length - 1]
  const videoEnd = last ? last.startSec + clipLength(last, fps) : 0
  let changed = false
  const tracks = p.tracks.map((t) => (t.kind !== 'audio' ? t : {
    ...t,
    clips: t.clips.map((c) => {
      if (c.id !== clipId || c.startSec >= videoEnd) return c
      const outSec = c.startSec + clipLength(c, fps) > videoEnd ? snapToFrame(c.inSec + (videoEnd - c.startSec), fps) : c.outSec
      const fadeOutSec = Math.min(Math.max(c.fadeOutSec ?? 0, 1.5), outSec - c.inSec)
      if (outSec === c.outSec && fadeOutSec === (c.fadeOutSec ?? 0)) return c
      changed = true
      return { ...c, outSec, fadeOutSec }
    }),
  }))
  return changed ? { ...p, tracks } : null
}

/** A text clip: a title, no media. */
export const isTitle = (c: MovieClip): boolean => !!c.title

export const textTrack = (p: MovieProject): MovieTrack | undefined => p.tracks.find((t) => t.kind === 'text')

/** Where the video ends (the last clip's end). */
const videoEnd = (p: MovieProject): number => {
  const clips = videoTrack(p).clips
  const last = clips[clips.length - 1]
  return last ? last.startSec + clipLength(last, p.settings.fps) : 0
}

/**
 * A title at a time (snapped to the frame grid), `TITLE_SEC` long or as long as the video left, linked to the video
 * clip under its start; the first one makes the text track, above the video track. Null past the video's end.
 */
export function addTitle(p: MovieProject, atSec: number, fps: number, newId: () => string, text = DEFAULT_TITLE.text): { project: MovieProject; clipId: string } | null {
  const at = snapToFrame(Math.max(0, atSec), fps)
  const len = snapToFrame(Math.min(TITLE_SEC, videoEnd(p) - at), fps)
  if (len < 1 / fps - 1e-9) return null
  const fade = Math.min(TITLE_FADE_SEC, len / 2)
  const clip: MovieClip = {
    id: newId(), assetId: '', startSec: at, inSec: 0, outSec: len, volume: 1,
    fadeInSec: fade, fadeOutSec: fade, title: { ...DEFAULT_TITLE, text },
  }
  const under = clipAtTime(p, at)
  if (under) clip.linkedTo = under.id
  const have = textTrack(p)
  const tracks = have
    ? p.tracks.map((t) => (t === have ? { ...t, clips: [...t.clips, clip].sort((a, b) => a.startSec - b.startSec) } : t))
    : [{ id: newId(), kind: 'text' as const, clips: [clip] }, ...p.tracks]
  return { project: { ...p, tracks }, clipId: clip.id }
}

/** Change a title's words or look; null for a clip that is no title or no change. */
export function setTitle(p: MovieProject, clipId: string, patch: Partial<TitleSpec>): MovieProject | null {
  let changed = false
  const tracks = p.tracks.map((t) => ({
    ...t,
    clips: t.clips.map((c) => {
      if (c.id !== clipId || !c.title) return c
      const title = { ...c.title, ...patch }
      if (JSON.stringify(title) === JSON.stringify(c.title)) return c
      changed = true
      return { ...c, title }
    }),
  }))
  return changed ? { ...p, tracks } : null
}

/** Put a title at a start (and length), on the frame grid, linked to the video clip under its new start. */
export function placeTitle(p: MovieProject, clipId: string, startSec: number, lengthSec?: number): MovieProject | null {
  const fps = p.settings.fps
  const tt = textTrack(p)
  const c = tt?.clips.find((x) => x.id === clipId)
  if (!tt || !c) return null
  const start = snapToFrame(Math.max(0, startSec), fps)
  const len = Math.max(1 / fps, snapToFrame(lengthSec ?? c.outSec - c.inSec, fps))
  const under = clipAtTime(p, start)
  const placed: MovieClip = { ...c, startSec: start, inSec: 0, outSec: len }
  if (under) placed.linkedTo = under.id
  else delete placed.linkedTo
  if (JSON.stringify(placed) === JSON.stringify(c)) return null
  const clips = tt.clips.map((x) => (x.id === clipId ? placed : x)).sort((a, b) => a.startSec - b.startSec)
  return { ...p, tracks: p.tracks.map((t) => (t === tt ? { ...t, clips } : t)) }
}

/** Simple's title at the start: the title that begins at 0 s. */
export const startTitle = (p: MovieProject): MovieClip | undefined => textTrack(p)?.clips.find((c) => c.title && c.startSec === 0)

/** Simple's "Title at the start": made at 0 s with the default look, its words changed, removed when empty. */
export function setStartTitle(p: MovieProject, text: string, newId: () => string): MovieProject | null {
  const have = startTitle(p)
  if (!text) return have ? rippleDelete(p, [have.id]) : null
  if (have) return setTitle(p, have.id, { text })
  return addTitle(p, 0, p.settings.fps, newId, text)?.project ?? null
}

/** The video clip showing at a time; inside a transition, the incoming clip. */
export function clipAtTime(p: MovieProject, sec: number): MovieClip | null {
  let found: MovieClip | null = null
  for (const c of videoTrack(p).clips) {
    if (c.startSec <= sec + 1e-9 && sec < c.startSec + clipLength(c, p.settings.fps) - 1e-9) found = c
  }
  return found
}
