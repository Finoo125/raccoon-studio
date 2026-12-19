/**
 * Edit Video's Mark an area, the pure parts (spec docs/superpowers/specs/2026-11-29-edit-video-mark-area-design.md):
 * which frame is under the playhead, how a still lines up with the render, when a follow is still the one the
 * keys made, and what a marked job carries.
 */
import { clipPlayUrl } from './edit-source'
import { MASK_PAINT } from '@/lib/generation/mask-area'
import { H3_MARK_GROW_DEFAULT, H3_MARK_SOFT_DEFAULT, h3EditSize } from '@/lib/workflows/minimax-h3'
import { videoEditTaskById, videoEditTaskOf } from '@/lib/workflows/video-edit-tasks'
import type { MarkKey, VideoGenerationParams } from '@/types/video-workflow'

export type { MarkKey }

/** A followed mark: the render's lossless mask clip, its MP4 copy for the overlay, the marked share per frame. */
export interface MarkTrack {
  /** A LoadVideo value: '<path> [output]'. */
  file: string
  /** A `/api/video/file` URL (never ComfyUI's /view). */
  overlay: string
  /** Marked share of each frame, 0–1; empty = unknown (a mark brought back by Regenerate). */
  shares: number[]
  /** `keysSignature` of the keys, follow switch, clip and render size it was made from. */
  signature: string
}

export const MAX_MARK_KEYS = 8
/** The builder's defaults (it owns them: edit-source imports the builder, so the builder cannot import this file). */
export const EDIT_VIDEO_GROW_DEFAULT = H3_MARK_GROW_DEFAULT
export const EDIT_VIDEO_SOFT_DEFAULT = H3_MARK_SOFT_DEFAULT

const FPS = 24

/** The 24 fps frame under the playhead, clamped to the rendered length. */
export function frameAt(seconds: number, frames: number): number {
  return Math.min(Math.max(Math.floor(seconds * FPS), 0), Math.max(frames - 1, 0))
}

/** The part of a `srcW×srcH` frame that VideoHelperSuite keeps when it scales to cover `w×h` and centre-crops. */
export function coverCrop(srcW: number, srcH: number, w: number, h: number): { sx: number; sy: number; sw: number; sh: number } {
  const scale = Math.max(w / srcW, h / srcH)
  const sw = Math.min(srcW, w / scale)
  const sh = Math.min(srcH, h / scale)
  return { sx: (srcW - sw) / 2, sy: (srcH - sh) / 2, sw, sh }
}

/** The size the edit renders at, which is the size the follow tracks at (`h3EditSize`). */
export type MarkSize = { w: number; h: number }

/**
 * Identifies the keys, the follow switch, the clip and the render size a follow was made from; key order does not
 * matter. The size counts because the follow is made at the render size: another tier needs another follow.
 */
export function keysSignature(keys: MarkKey[], follow: boolean, clip: string | null, size: MarkSize | null): string {
  const sorted = [...keys].sort((a, b) => a.frame - b.frame).map((k) => `${k.frame}:${k.mask}`)
  return `${clip ?? ''}|${size ? `${size.w}x${size.h}` : ''}|${follow ? 1 : 0}|${sorted.join(',')}`
}

/** Runs of frames where nothing is marked (the strip's "lost"). */
export function lostRuns(shares: number[]): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = []
  shares.forEach((s, i) => {
    if (s > 0) return
    const last = runs[runs.length - 1]
    if (last && last.end === i - 1) last.end = i
    else runs.push({ start: i, end: i })
  })
  return runs
}

/** What a marked job carries (stamped on every version at Generate). */
export function markJobFields(
  keys: MarkKey[],
  track: MarkTrack,
  follow: boolean,
  grow: number,
  soft: number,
): Pick<VideoGenerationParams, 'editWhere' | 'editTrack' | 'editKeys' | 'editMarkFollow' | 'editGrow' | 'editSoft'> {
  return { editWhere: 'area', editTrack: track.file, editKeys: keys, editMarkFollow: follow, editGrow: grow, editSoft: soft }
}

/** The overlay MP4 the follow saves beside its track: `<name>_00001.mkv` → `<name>-overlay_00001.mp4`. */
export function overlayUrlFor(trackFile: string): string {
  return clipPlayUrl(trackFile.replace(/_(\d+)\.mkv( \[output\])?$/, '-overlay_$1.mp4$2'))
}

/**
 * What a marked area renders with: Exactly and no edited first frame (both redraw the whole frame, which a mask
 * holding the rest to the source pulls against). The form shows them greyed; this is what it renders.
 */
export function withMarkedArea(p: VideoGenerationParams): VideoGenerationParams {
  if (p.mode !== 'edit' || p.editWhere !== 'area') return p
  // Read without the first frame: here it is one the mark drops, not Follow an edited frame (whose own task says so).
  if (videoEditTaskById(videoEditTaskOf({ ...p, editFollow: undefined, editFirstFrame: undefined })).where === 'whole') return p
  return { ...p, editFollow: 'exact', editFirstFrame: undefined }
}

/** A marked frame's key once its mask is uploaded; a frame with nothing marked (`maskName` null) has none. */
export function keyFromExport(frame: number, image: string, maskName: string | null): MarkKey | null {
  return maskName ? { frame, image, mask: maskName } : null
}

/**
 * The follow holds the mark on no frame but the marked ones. Each key frame keeps its drawn mark whatever SAM saw,
 * so a mark SAM cannot follow at all still has its keys; rendering it would change one frame in a blink.
 */
export function lostEverywhere(shares: number[], keyFrames: number[]): boolean {
  return shares.length > 0 && shares.every((v, i) => v === 0 || keyFrames.includes(i))
}

/** The strip's line: where the follow lost the mark, in seconds of the clip. */
export function lostSummary(shares: number[]): string {
  const runs = lostRuns(shares)
  const lost = runs.reduce((n, r) => n + r.end - r.start + 1, 0)
  if (lost === 0) return 'Followed on every frame'
  if (lost === shares.length) return 'Lost on every frame'
  const where = runs.length === 1
    ? `${(runs[0].start / FPS).toFixed(1)}–${((runs[0].end + 1) / FPS).toFixed(1)} s`
    : `in ${runs.length} places`
  return `Lost on ${lost} of ${shares.length} frames (${where})`
}

/** A grey mask frame (RGBA) → the mark's paint over the player: marked pixels see-through pink, the rest clear. */
export function paintFromGrey(rgba: Uint8ClampedArray, alpha: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length)
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = MASK_PAINT[0]
    out[i + 1] = MASK_PAINT[1]
    out[i + 2] = MASK_PAINT[2]
    out[i + 3] = rgba[i] > 127 ? alpha : 0
  }
  return out
}

/**
 * A marked job's mark, brought back by Regenerate or Recent's reuse — only onto the clip it was made from (its
 * `editFrom` is the clip on the canvas), never onto another. The follow comes back fresh; its shares are unknown.
 */
export function restorableVideoMark(
  p: VideoGenerationParams,
  currentClip: string | null,
): { keys: MarkKey[]; track: MarkTrack | null; follow: boolean; grow: number; soft: number } | null {
  if (p.editWhere !== 'area' || !p.editKeys?.length || !currentClip || p.editFrom !== currentClip) return null
  const follow = p.editMarkFollow ?? true
  const track = p.editTrack
    ? { file: p.editTrack, overlay: overlayUrlFor(p.editTrack), shares: [], signature: keysSignature(p.editKeys, follow, currentClip, h3EditSize(p)) }
    : null
  return { keys: p.editKeys, track, follow, grow: p.editGrow ?? EDIT_VIDEO_GROW_DEFAULT, soft: p.editSoft ?? EDIT_VIDEO_SOFT_DEFAULT }
}
