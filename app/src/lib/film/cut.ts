import type { AssetShot, MovieAsset, MovieClip, MovieProject, TitleFont, TitlePlace, TitleSpec } from '@/types/movie'
import { SHAPE_SIZES } from '@/types/movie'
import { clipLength, relayoutVideo, snapToFrame, textTrack, videoTrack } from '@/lib/video-edit/timeline'
import { DEFAULT_TITLE, TITLE_FADE_SEC } from '@/lib/video-edit/title'
import { isOutputClip } from './prefills'

/**
 * Film API cuts (light editor spec §4.5): a Raccoon Film Studio film path made into a Video Editing project, and later
 * what changed on the map brought into it. Pure: the route probes the files and hands each take's asset in (`assetOf`).
 */

export interface CutTake { id: string; file: string; durationS?: number }
export interface CutShot {
  node: string; name: string; index: number; chapter?: string; color?: string; after?: string
  /** The picked take's id. */
  picked: string
  takes: CutTake[]
  /** The picked take's out: its trim's out, or where the next shot's hand-off frame is. */
  outSec?: number
  /** The picked take's in: its trim's in on the story map (`trims: true`). */
  inSec?: number
  /** Sound fades in seconds (0 < x ≤ 1): a dip at a join that is not a Continue (story-map joins §6). */
  soundIn?: number
  soundOut?: number
}
/** A Film Studio title (`trims: true`): on its shot's first clip, `atSec` after that clip's start, `lengthSec` long. */
export interface CutTitle { node: string; text: string; atSec: number; lengthSec: number; place?: TitlePlace; size?: number; font?: TitleFont }
/** `titles`: the film's titles, sent when they changed; none = the titles stay as they are (`updateCut`). */
export interface CutRequest { name: string; shape: '16:9' | '9:16' | '1:1'; shots: CutShot[]; titles?: CutTitle[] }

const COLORS = ['blue', 'purple', 'green', 'red', 'yellow', 'grey']
const SHAPES = ['16:9', '9:16', '1:1']
const PLACES: TitlePlace[] = ['top-left', 'top', 'top-right', 'left', 'middle', 'right', 'bottom-left', 'bottom', 'bottom-right']
const FONTS: TitleFont[] = ['display', 'body', 'mono']
const MAX_TITLES = 50
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length <= max
const optText = (v: unknown) => v === undefined || text(v)
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e5
const fade = (v: unknown) => v === undefined || (typeof v === 'number' && v > 0 && v <= 1)

/** The request, or the 400 message. */
export function checkCutRequest(body: unknown): CutRequest | string {
  if (!isObj(body) || !text(body.name) || !SHAPES.includes(body.shape as string)) return 'Send { name, shape, shots }'
  const shots = body.shots
  if (!Array.isArray(shots) || shots.length < 1 || shots.length > 500) return 'A cut has 1 to 500 shots'
  for (const s of shots) {
    if (!isObj(s) || !text(s.node, 100) || !text(s.name) || !Number.isInteger(s.index) || (s.index as number) < 1) return 'Every shot needs node, name and index'
    if (!optText(s.chapter) || !optText(s.after) || (s.color !== undefined && !COLORS.includes(s.color as string))) return 'A shot has a bad chapter, colour or after'
    if (s.outSec !== undefined && !num(s.outSec)) return 'A shot has a bad outSec'
    if (s.inSec !== undefined && (!num(s.inSec) || (s.outSec !== undefined && (s.inSec as number) >= (s.outSec as number)))) return 'A shot has a bad inSec'
    if (!fade(s.soundIn) || !fade(s.soundOut)) return 'A shot has a bad soundIn or soundOut'
    const takes = s.takes
    if (!Array.isArray(takes) || takes.length < 1 || takes.length > 20) return 'A shot has 1 to 20 takes'
    if (!takes.every((t) => isObj(t) && text(t.id, 100) && isOutputClip(t.file) && (t.durationS === undefined || num(t.durationS)))) {
      return 'A take is not a clip in ComfyUI’s output folder'
    }
    if (!text(s.picked, 100) || !takes.some((t) => t.id === s.picked)) return 'A shot’s picked take is not one of its takes'
  }
  if (body.titles !== undefined) {
    const nodes = new Set(shots.map((s) => s.node))
    if (!Array.isArray(body.titles) || body.titles.length > MAX_TITLES) return `A cut has up to ${MAX_TITLES} titles`
    for (const t of body.titles) {
      if (!isObj(t) || !text(t.node, 100) || !nodes.has(t.node) || !text(t.text, 300) || !t.text.trim()) return 'Every title needs words and a shot of the cut'
      if (!num(t.atSec) || !num(t.lengthSec) || t.lengthSec === 0) return 'A title has a bad atSec or lengthSec'
      if ((t.place !== undefined && !PLACES.includes(t.place as TitlePlace)) || (t.font !== undefined && !FONTS.includes(t.font as TitleFont))
        || (t.size !== undefined && !(typeof t.size === 'number' && t.size >= 3 && t.size <= 25))) return 'A title has a bad place, size or font'
    }
  }
  return body as unknown as CutRequest
}

/** Every take file of the request, once. */
export function cutFiles(req: CutRequest): string[] {
  return [...new Set(req.shots.flatMap((s) => s.takes.map((t) => t.file)))]
}

/** `durationSec`: the take's length, which the out the cut sets never passes. */
function shotOf(s: CutShot, take: CutTake, k: number, durationSec: number): AssetShot {
  const picked = take.id === s.picked
  return {
    node: s.node, id: take.id, name: s.name, index: s.index, take: k + 1, takes: s.takes.length, picked,
    ...(s.chapter ? { chapter: s.chapter } : {}), ...(s.color ? { color: s.color } : {}), ...(s.after ? { after: s.after } : {}),
    ...(picked && s.outSec !== undefined ? { autoOut: Math.min(s.outSec, durationSec) } : {}),
    ...(picked && s.inSec ? { autoIn: Math.min(s.inSec, durationSec) } : {}),
    ...(picked && s.soundIn ? { soundIn: s.soundIn } : {}), ...(picked && s.soundOut ? { soundOut: s.soundOut } : {}),
  }
}

const onTrack = (p: MovieProject, clips: MovieClip[]): MovieProject =>
  ({ ...p, tracks: p.tracks.map((t) => (t === videoTrack(p) ? { ...t, clips } : t)) })

const outOf = (s: CutShot, a: MovieAsset) => Math.min(s.outSec ?? a.durationSec, a.durationSec)
const inOf = (s: CutShot, a: MovieAsset) => Math.min(s.inSec ?? 0, a.durationSec)

const TITLE_KEYS = ['text', 'font', 'size', 'color', 'edge', 'place'] as const

/**
 * The cut's titles on the text track (Film Studio's cut round). A title it placed before that is still asked for stays,
 * as it set it or as the patron changed it since (its `filmTitle` remembers what was asked). One no longer asked for
 * goes while it is as it was set; one the patron changed is theirs from now on (its `filmTitle` dropped). Each title
 * asked for anew goes on its shot's first clip with Raccoon's title look and fades, linked to it so it moves with it.
 * A shot the patron took out shows none.
 */
function withTitles(p: MovieProject, titles: CutTitle[]): MovieProject {
  const fps = p.settings.fps
  const f = (sec: number) => Math.round(sec * fps)
  const clips = videoTrack(p).clips
  const startOf = new Map(clips.map((c) => [c.id, c.startSec]))
  const fade = (len: number) => Math.min(TITLE_FADE_SEC, len / 2)
  const asSet = (c: MovieClip, t: NonNullable<MovieClip['filmTitle']>) => {
    const linked = c.linkedTo === undefined ? undefined : startOf.get(c.linkedTo)
    return linked !== undefined && !!c.title && !c.title.at && !c.title.box && TITLE_KEYS.every((k) => c.title![k] === t.title[k])
      && f(c.startSec - linked) === f(t.offsetSec) && f(clipLength(c, fps)) === f(t.lengthSec)
      && same(c.fadeInSec ?? 0, fade(t.lengthSec)) && same(c.fadeOutSec ?? 0, fade(t.lengthSec))
  }
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  const last = clips.at(-1)
  const end = last ? last.startSec + clipLength(last, fps) : 0
  const wanted = titles.flatMap((t) => {
    const under = clips.find((c) => assets.get(c.assetId)?.shot?.node === t.node)
    if (!under) return []
    const start = snapToFrame(under.startSec + t.atSec, fps)
    const len = snapToFrame(Math.min(t.lengthSec, end - start), fps)
    if (len < 1 / fps - 1e-9) return []
    const title: TitleSpec = { ...DEFAULT_TITLE, text: t.text, ...(t.font ? { font: t.font } : {}), ...(t.size ? { size: t.size } : {}), ...(t.place ? { place: t.place } : {}) }
    return [{ under, start, len, record: { node: t.node, title, offsetSec: start - under.startSec, lengthSec: len } }]
  })
  const asked = (r: NonNullable<MovieClip['filmTitle']>, w: (typeof wanted)[number]['record']) => r.node === w.node
    && TITLE_KEYS.every((k) => r.title[k] === w.title[k]) && f(r.offsetSec) === f(w.offsetSec) && f(r.lengthSec) === f(w.lengthSec)
  const standing = new Set<number>()
  const tt = textTrack(p)
  const kept = (tt?.clips ?? []).flatMap((c): MovieClip[] => {
    if (!c.filmTitle) return [c]
    const k = wanted.findIndex((w, i) => !standing.has(i) && asked(c.filmTitle!, w.record))
    if (k >= 0) { standing.add(k); return [c] }
    if (asSet(c, c.filmTitle)) return []
    const { filmTitle: _f, ...mine } = c // eslint-disable-line @typescript-eslint/no-unused-vars
    return [mine]
  })
  const placed = wanted.flatMap(({ under, start, len, record }, i): MovieClip[] => (standing.has(i) ? [] : [{
    id: crypto.randomUUID(), assetId: '', startSec: start, inSec: 0, outSec: len, volume: 1, fadeInSec: fade(len), fadeOutSec: fade(len),
    title: record.title, linkedTo: under.id, filmTitle: record,
  }]))
  if (!tt && !placed.length) return p
  const all = [...kept, ...placed].sort((a, b) => a.startSec - b.startSec)
  return { ...p, tracks: tt ? p.tracks.map((t) => (t === tt ? { ...t, clips: all } : t)) : [{ id: crypto.randomUUID(), kind: 'text', clips: all }, ...p.tracks] }
}

/** A clip with these sound fades (none = the field left out); one that has them already stays as it is. */
function withFades(c: MovieClip, fadeIn: number | undefined, fadeOut: number | undefined): MovieClip {
  if (same(c.fadeInSec ?? 0, fadeIn ?? 0) && same(c.fadeOutSec ?? 0, fadeOut ?? 0)) return c
  const { fadeInSec: _i, fadeOutSec: _o, ...rest } = c // eslint-disable-line @typescript-eslint/no-unused-vars
  return { ...rest, ...(fadeIn ? { fadeInSec: fadeIn } : {}), ...(fadeOut ? { fadeOutSec: fadeOut } : {}) }
}

/** The project as the film path's rough cut: every take an asset, the picked one of each shot a clip, in path order. */
export function makeCut(project: MovieProject, req: CutRequest, assetOf: (file: string) => MovieAsset): MovieProject {
  const assets: MovieAsset[] = []
  const clips: MovieClip[] = []
  for (const s of req.shots) {
    s.takes.forEach((t, k) => {
      const probed = assetOf(t.file)
      const a: MovieAsset = { ...probed, shot: shotOf(s, t, k, probed.durationSec) }
      assets.push(a)
      if (t.id === s.picked) clips.push(withFades({ id: crypto.randomUUID(), assetId: a.id, startSec: 0, inSec: inOf(s, a), outSec: outOf(s, a), volume: 1 }, s.soundIn, s.soundOut))
    })
  }
  const settings = { ...SHAPE_SIZES[req.shape], fps: 24, shape: req.shape }
  const laid = relayoutVideo(onTrack({ ...project, name: req.name.trim() || 'Rough cut', settings, assets: [...project.assets, ...assets] }, clips))
  return withTitles(laid, req.titles ?? [])
}

function same(a: number, b: number) { return Math.abs(a - b) < 1e-6 }

/**
 * What changed on the map, brought into a cut (spec §4.5): new takes become assets; clips of a shot whose pick changed
 * move to the new pick keeping their trim; an in or out the cut set itself follows a new trim or hand-off; titles sent
 * again replace the ones the cut set (`withTitles`); shots new on the path come
 * in after their path neighbour; shots that left the path go off the track (their assets stay). Otherwise the patron's
 * order, cuts and trims stay as they are.
 */
export function updateCut(project: MovieProject, req: CutRequest, assetOf: (file: string) => MovieAsset): MovieProject {
  const fps = project.settings.fps
  const byNode = new Map(req.shots.map((s) => [s.node, s]))
  // On the path in the cut before (a shot that left the path lost its index): a shot the patron removed stays out, one
  // that left the path and comes back is cut in again.
  const known = new Set(project.assets.flatMap((a) => (a.shot?.index !== undefined ? [a.shot.node] : [])))
  // The pick and the in and out the cut set, before this update.
  const before = new Map<string, { picked?: MovieAsset; auto: number; autoIn: number; soundIn?: number; soundOut?: number }>()
  for (const a of project.assets) {
    if (a.shot?.picked) before.set(a.shot.node, { picked: a, auto: a.shot.autoOut ?? a.durationSec, autoIn: a.shot.autoIn ?? 0, soundIn: a.shot.soundIn, soundOut: a.shot.soundOut })
  }
  // Ins and outs compared in whole frames, as the layout snaps them (an out never past the take's last frame): the cut
  // remembers them unsnapped.
  const frame = (sec: number) => Math.round(sec * fps)
  const outFrame = (sec: number, dur: number) => Math.min(frame(sec), Math.floor(dur * fps + 1e-6))
  const moved = new Set<string>()
  const assets = project.assets.map((a) => {
    if (!a.shot) return a
    const s = byNode.get(a.shot.node)
    if (!s) {
      const { index: _gone, ...rest } = a.shot // eslint-disable-line @typescript-eslint/no-unused-vars
      return { ...a, shot: rest } // keeps its pick: the tray shows the take that was cut
    }
    const k = s.takes.findIndex((t) => t.id === a.shot!.id)
    // A take deleted on the map: never the pick again, and not offered (unless a clip still plays it).
    if (k < 0) return { ...a, shot: { ...a.shot, picked: false, gone: true } }
    // A take Raccoon lost and Film Studio uploaded again: the same asset, on the new file.
    const now = assetOf(s.takes[k].file)
    if (now.path !== a.path) { moved.add(a.id); return { ...now, id: a.id, shot: shotOf(s, s.takes[k], k, now.durationSec) } }
    return { ...a, shot: shotOf(s, s.takes[k], k, a.durationSec) }
  })
  for (const s of req.shots) {
    s.takes.forEach((t, k) => {
      if (assets.some((a) => a.shot?.node === s.node && a.shot.id === t.id)) return
      const probed = assetOf(t.file)
      assets.push({ ...probed, shot: shotOf(s, t, k, probed.durationSec) })
    })
  }
  const assetById = new Map(assets.map((a) => [a.id, a]))
  const pickedOf = (node: string) => assets.find((a) => a.shot?.node === node && a.shot.picked)!

  let clips = videoTrack(project).clips.flatMap((c): MovieClip[] => {
    const node = assetById.get(c.assetId)?.shot?.node
    if (!node) return [c]
    const s = byNode.get(node)
    if (!s) return [] // left the film path: off the track, its assets stay
    const old = before.get(node)
    if (!old?.picked || c.assetId !== old.picked.id) return [c] // a take the patron chose stays
    const to = pickedOf(node)
    const dur = old.picked.durationSec
    const outSec = outFrame(c.outSec, dur) === outFrame(old.auto, dur) ? outOf(s, to) : Math.min(c.outSec, to.durationSec)
    const inSec = Math.min(frame(c.inSec) === frame(old.autoIn) ? inOf(s, to) : c.inSec, Math.max(0, outSec - 1 / fps))
    return [{ ...c, assetId: to.id, inSec, outSec }]
  }).map((c) => {
    if (!moved.has(c.assetId)) return c
    const outSec = Math.min(c.outSec, assetById.get(c.assetId)!.durationSec)
    return { ...c, outSec, inSec: Math.min(c.inSec, Math.max(0, outSec - 1 / fps)) }
  }).map((c) => {
    // A sound fade the cut set follows the map's (story-map joins §6); one the patron set stays.
    const node = assetById.get(c.assetId)?.shot?.node
    const s = node ? byNode.get(node) : undefined
    const old = node ? before.get(node) : undefined
    if (!s || !old) return c
    const ours = (now: number | undefined, set: number | undefined) => same(now ?? 0, set ?? 0)
    return withFades(c, ours(c.fadeInSec, old.soundIn) ? s.soundIn : c.fadeInSec, ours(c.fadeOutSec, old.soundOut) ? s.soundOut : c.fadeOutSec)
  })

  // Shots new on the path come in after the last clip of the nearest earlier path shot in the cut.
  req.shots.forEach((s, i) => {
    if (known.has(s.node)) return
    const a = pickedOf(s.node)
    const clip = withFades({ id: crypto.randomUUID(), assetId: a.id, startSec: 0, inSec: inOf(s, a), outSec: outOf(s, a), volume: 1 }, s.soundIn, s.soundOut)
    let at = 0
    for (let j = i - 1; j >= 0 && at === 0; j--) {
      const node = req.shots[j].node
      const last = clips.map((c) => assetById.get(c.assetId)?.shot?.node).lastIndexOf(node)
      if (last >= 0) at = last + 1
    }
    clips = [...clips.slice(0, at), clip, ...clips.slice(at)]
    assetById.set(a.id, a)
  })
  const laid = relayoutVideo(onTrack({ ...project, name: req.name.trim() || project.name, assets }, clips), project)
  return req.titles ? withTitles(laid, req.titles) : laid
}
