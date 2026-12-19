import type { MovieAsset, MovieClip, MovieProject } from '@/types/movie'
import { clipLength, editVideo, videoTrack } from './timeline'

/**
 * The film layout's reading of a cut made by the Film API (light editor spec §4.4): which shot each clip is, its
 * chapter, the joints between shots, the shots not in the cut, and a shot's other takes. Pure.
 */

/** "7 · The storm rolls in"; the name alone off the film path; the file name for a clip that is no shot. */
export function shotLabel(asset: MovieAsset | undefined): string {
  if (!asset) return ''
  const s = asset.shot
  if (!s) return asset.filename.replace(/\.[^.]+$/, '')
  return s.index ? `${s.index} · ${s.name}` : s.name
}

const assetMap = (p: MovieProject) => new Map(p.assets.map((a) => [a.id, a]))

/** The chapter row above the clips: neighbouring clips of one chapter make one band. */
export function chapterBands(p: MovieProject): { chapter: string; color?: string; startSec: number; endSec: number }[] {
  const assets = assetMap(p)
  const bands: { chapter: string; color?: string; startSec: number; endSec: number }[] = []
  for (const c of videoTrack(p).clips) {
    const s = assets.get(c.assetId)?.shot
    const end = c.startSec + clipLength(c, p.settings.fps)
    const last = bands[bands.length - 1]
    if (!s?.chapter) continue
    if (last && last.chapter === s.chapter && Math.abs(last.endSec - c.startSec) < 1e-6) last.endSec = end
    else bands.push({ chapter: s.chapter, ...(s.color ? { color: s.color } : {}), startSec: c.startSec, endSec: end })
  }
  return bands
}

/** The cuts between clips; `continued` when the right shot continues the left one on the map (⛓). */
export function jointsOf(p: MovieProject): { leftId: string; rightId: string; atSec: number; continued: boolean }[] {
  const assets = assetMap(p)
  const clips = videoTrack(p).clips
  return clips.slice(1).map((right, i) => {
    const left = clips[i]
    const l = assets.get(left.assetId)?.shot
    const r = assets.get(right.assetId)?.shot
    return { leftId: left.id, rightId: right.id, atSec: right.startSec, continued: !!l && !!r && r.after === l.node && l.node !== r.node }
  })
}

/** "Not in the cut": each shot with takes but no clip on the track, as its picked take; path order, off-path last. */
export function trayShots(p: MovieProject): MovieAsset[] {
  const assets = assetMap(p)
  const inCut = new Set(videoTrack(p).clips.map((c) => assets.get(c.assetId)?.shot?.node).filter(Boolean))
  const byNode = new Map<string, MovieAsset>()
  for (const a of p.assets) {
    if (!a.shot || inCut.has(a.shot.node)) continue
    const have = byNode.get(a.shot.node)
    if (!have || (a.shot.picked && !have.shot!.picked)) byNode.set(a.shot.node, a)
  }
  return [...byNode.values()].sort((a, b) => (a.shot!.index ?? Infinity) - (b.shot!.index ?? Infinity))
}

/** Where a shot put back from the tray goes: after the last clip of the nearest earlier path shot in the cut, else first. */
/** How long a shot put back from the tray plays: to the out the cut gave it (its trim or hand-off), within its take. */
export const putBackLength = (a: MovieAsset): number => Math.min(a.shot?.autoOut ?? a.durationSec, a.durationSec)
/** Where it starts: the in the cut gave it (its trim on the story map). */
export const putBackIn = (a: MovieAsset): number => Math.min(a.shot?.autoIn ?? 0, a.durationSec)

export function putBackIndex(p: MovieProject, node: string): number {
  const assets = assetMap(p)
  const index = p.assets.find((a) => a.shot?.node === node)?.shot?.index
  if (!index) return videoTrack(p).clips.length
  const clips = videoTrack(p).clips
  let best = -1, at = 0
  clips.forEach((c, i) => {
    const k = assets.get(c.assetId)?.shot?.index
    if (k !== undefined && k < index && k >= best) { best = k; at = i + 1 }
  })
  return at
}

/** Every take of the clip's shot, by take number. */
export function otherTakes(p: MovieProject, clipId: string): MovieAsset[] {
  const assets = assetMap(p)
  const clip = videoTrack(p).clips.find((c) => c.id === clipId)
  const node = clip && assets.get(clip.assetId)?.shot?.node
  if (!node) return []
  return p.assets.filter((a) => a.shot?.node === node && (!a.shot.gone || a.id === clip.assetId)).sort((a, b) => a.shot!.take - b.shot!.take)
}

/** The clip plays another take: its trim kept, clamped to that take's length. Only this clip (one half of a cut shot). */
export function swapTake(p: MovieProject, clipId: string, assetId: string): MovieProject | null {
  const to = p.assets.find((a) => a.id === assetId)
  if (!to || to.offline || to.kind !== 'video') return null
  const minLen = 1 / p.settings.fps
  return editVideo(p, (clips) => {
    const c = clips.find((x) => x.id === clipId)
    if (!c || c.assetId === assetId) return null
    const outSec = Math.min(c.outSec, to.durationSec)
    const inSec = Math.min(c.inSec, Math.max(0, outSec - minLen))
    return clips.map((x) => (x.id === clipId ? { ...x, assetId, inSec, outSec } : x))
  })
}

/** The whole take's filmstrip, sized and shifted so a clip box `widthPx` wide shows only its used part. */
export function stripBox(clip: MovieClip, asset: MovieAsset, widthPx: number): { width: number; left: number } {
  const used = clip.outSec - clip.inSec
  const perSec = used > 0 ? widthPx / used : 0
  return { width: asset.durationSec * perSec, left: -clip.inSec * perSec }
}

/** ↑ ↓: the previous (`dir` −1) or next (+1) cut from `sec`; the start and end of the film count as cuts. */
export function cutNear(p: MovieProject, sec: number, dir: 1 | -1): number {
  const clips = videoTrack(p).clips
  const last = clips[clips.length - 1]
  const cuts = [0, ...clips.slice(1).map((c) => c.startSec), last ? last.startSec + clipLength(last, p.settings.fps) : 0]
  const eps = 1e-6
  if (dir > 0) return cuts.find((t) => t > sec + eps) ?? cuts[cuts.length - 1]
  return [...cuts].reverse().find((t) => t < sec - eps) ?? 0
}

/** Use the whole take: the clip plays its file from start to end again; null when it already does. */
export function wholeTake(p: MovieProject, clipId: string): MovieProject | null {
  const clip = videoTrack(p).clips.find((c) => c.id === clipId)
  const asset = clip && p.assets.find((a) => a.id === clip.assetId)
  if (!asset || asset.kind !== 'video') return null
  return editVideo(p, (clips) => clips.map((c) => (c.id === clipId ? { ...c, inSec: 0, outSec: asset.durationSec } : c)))
}
