import type { MovieAsset, MovieProject } from '@/types/movie'
import { relayoutVideo, videoTrack } from './timeline'

/**
 * Put back in Video Editing (spec §7 "Edit with AI"): the clip plays the edited file whole, where it was, keeping its
 * look, speed, frame and sound settings. The edit was made from the clip's trimmed range, so what was at media time t
 * of the old file is at t − inSec of the new one: freezes and volume points move by the old `inSec` (those outside the
 * new file are dropped), and a followed face is found again (`followFace: {}`), since the edit may have moved it.
 * Later clips move by the length change (gapless). Null when the clip is gone.
 */
export function putBack(p: MovieProject, clipId: string, asset: MovieAsset): MovieProject | null {
  const vt = videoTrack(p)
  const c = vt.clips.find((x) => x.id === clipId)
  if (!c) return null
  const shift = c.inSec
  const len = asset.durationSec
  const within = (t: number) => t >= 0 && t < len
  const next = { ...c, assetId: asset.id, inSec: 0, outSec: len }
  if (c.freezes) {
    const f = c.freezes.map((x) => ({ ...x, atSec: x.atSec - shift })).filter((x) => within(x.atSec))
    if (f.length) next.freezes = f
    else delete next.freezes
  }
  if (c.volumePoints) {
    const v = c.volumePoints.map((x) => ({ ...x, atSec: x.atSec - shift })).filter((x) => within(x.atSec))
    if (v.length) next.volumePoints = v
    else delete next.volumePoints
  }
  if (c.frame?.followFace) next.frame = { ...c.frame, followFace: {} }
  const assets = p.assets.some((a) => a.id === asset.id) ? p.assets : [...p.assets, asset]
  return relayoutVideo({ ...p, assets, tracks: p.tracks.map((t) => (t === vt ? { ...t, clips: t.clips.map((x) => (x.id === clipId ? next : x)) } : t)) }, p)
}
