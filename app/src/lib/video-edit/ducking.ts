import type { DuckSource, MovieClip, MovieProject, VolumePoint } from '@/types/movie'
import { buildPlan, type PlanAudio, type RenderPlan } from './plan'
import type { DerivedFiles } from './derive-spec'
import { mediaLength } from './timeline'
import { gainAt, toDb } from './sound'

/**
 * "Quieter when people talk" (spec §4.7, like Premiere's ducking): the sounds a music clip listens to are measured
 * (`envelopeFor`, RMS per 50 ms), where they speak is found, and the music gets volume points that dip under it. The
 * points are ordinary volume points (flagged `duck`), so both renderers play them like any other line.
 */

/** The envelope's hop: one level every 50 ms. */
export const HOP_SEC = 0.05
/** A sound speaks where its level is above max(this, its own quiet level + FLOOR_MARGIN_DB). */
export const SPEECH_MIN_DB = -45
export const FLOOR_MARGIN_DB = 10
/** Pauses shorter than this are part of the speech; bursts shorter than MIN_SPEECH_SEC are noise. */
export const MERGE_GAP_SEC = 0.4
export const MIN_SPEECH_SEC = 0.1
/** The music starts down this long before the speech and comes back up over this long after it. */
export const DUCK_DOWN_SEC = 0.15
export const DUCK_UP_SEC = 0.35

export type Region = { startSec: number; endSec: number }

/** The plan's sounds a ducking clip listens to: Voice tracks, or the clips' own sound and the Clip sound track. */
export function duckInputs(plan: RenderPlan, listensTo: DuckSource[]): PlanAudio[] {
  // A stand-in (part 7) plays its file at a rate the envelope reading ignores: ducking hears the made sound once it exists.
  return plan.audio.filter((a) => !a.standIn && (a.role === 'voice' ? listensTo.includes('voice') : (a.role === 'clip' || a.role === 'clip-sound') && listensTo.includes('clip-sound')))
}

/** The 10th percentile of a list (its quiet level). */
function quiet(levels: number[]): number {
  const finite = levels.filter(Number.isFinite).sort((a, b) => a - b)
  return finite.length ? finite[Math.floor(finite.length * 0.1)] : -Infinity
}

/** Where on the timeline any of these sounds speaks, merged and sorted. `env` is each sound's file envelope (dBFS). */
export function speechRegions(sounds: { audio: PlanAudio; fps: number; env: number[] }[]): Region[] {
  const active = new Set<number>() // timeline hops
  for (const { audio: a, fps, env } of sounds) {
    const start = a.startFrame / fps
    const len = a.frames / fps
    const first = Math.floor(start / HOP_SEC)
    const hops: { k: number; db: number }[] = []
    for (let k = first; (k + 0.5) * HOP_SEC < start + len; k++) {
      const t = (k + 0.5) * HOP_SEC - start // seconds into the sound
      if (t < 0) continue
      const e = env[Math.floor((a.srcInSec + t) / HOP_SEC)]
      if (e === undefined) continue
      hops.push({ k, db: e + toDb(gainAt(a.line, a.volume, t)) })
    }
    const threshold = Math.max(SPEECH_MIN_DB, quiet(hops.map((h) => h.db)) + FLOOR_MARGIN_DB)
    for (const h of hops) if (h.db > threshold) active.add(h.k)
  }
  const ks = [...active].sort((x, y) => x - y)
  const runs: Region[] = []
  for (const k of ks) {
    const last = runs[runs.length - 1]
    if (last && k * HOP_SEC - last.endSec < MERGE_GAP_SEC - 1e-9) last.endSec = (k + 1) * HOP_SEC
    else runs.push({ startSec: k * HOP_SEC, endSec: (k + 1) * HOP_SEC })
  }
  return runs.filter((r) => r.endSec - r.startSec >= MIN_SPEECH_SEC - 1e-9)
}

/**
 * A music clip's volume points with `regions` ducked by `reduceDb` (timeline regions; the points are in its media
 * time, at its level): its hand-made points stay, its old duck points go. Undefined when no point is left.
 */
export function duckPoints(clip: MovieClip, regions: Region[], reduceDb: number): VolumePoint[] | undefined {
  const s = clip.startSec
  const e = s + mediaLength(clip)
  const near = regions.filter((r) => r.endSec + DUCK_UP_SEC > s && r.startSec - DUCK_DOWN_SEC < e)
  // Dips whose ramps would meet become one.
  const dips: Region[] = []
  for (const r of near) {
    const last = dips[dips.length - 1]
    if (last && r.startSec - DUCK_DOWN_SEC <= last.endSec + DUCK_UP_SEC) last.endSec = Math.max(last.endSec, r.endSec)
    else dips.push({ ...r })
  }
  const v = clip.volume
  const low = v * 10 ** (-reduceDb / 20)
  const media = (t: number) => clip.inSec + (t - s)
  const ducked: VolumePoint[] = dips.flatMap((d) => [
    { atSec: media(d.startSec - DUCK_DOWN_SEC), gain: v, duck: true as const },
    { atSec: media(d.startSec), gain: low, duck: true as const },
    { atSec: media(d.endSec), gain: low, duck: true as const },
    { atSec: media(d.endSec + DUCK_UP_SEC), gain: v, duck: true as const },
  ])
  const points = [...(clip.volumePoints ?? []).filter((p) => !p.duck), ...ducked].sort((a, b) => a.atSec - b.atSec)
  return points.length ? points : undefined
}

/**
 * What a project's ducking depends on: each music clip with ducking settings (its place, trim, level and settings)
 * and the sounds they listen to. Its own volume points are left out, so applying them does not ask again.
 */
export function duckSignature(p: MovieProject, derived: DerivedFiles = {}): string {
  const music = p.tracks.filter((t) => t.kind === 'audio' && t.role === 'music').flatMap((t) => t.clips)
    .filter((c) => c.ducking || c.volumePoints?.some((x) => x.duck))
  if (music.length === 0) return ''
  const plan = buildPlan(p, undefined, derived)
  const listened = duckInputs(plan, ['voice', 'clip-sound'])
  return JSON.stringify({
    fps: plan.fps,
    music: music.map((c) => [c.id, c.startSec, c.inSec, c.outSec, c.volume, c.ducking]),
    listened: listened.map((a) => [a.role, a.assetPath, a.startFrame, a.frames, a.srcInSec, a.volume, a.line]),
  })
}
