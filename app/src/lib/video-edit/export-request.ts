import type { ProjectShape } from '@/types/movie'
import { EXPORT_PRESETS, type ExportFormat, type ExportPreset } from './export-presets'

export interface ExportRequest {
  presetId: ExportPreset['id']
  height: 720 | 1080 | 2160
  /** 36 = Smoother motion: the ffmpeg pass renders 24 fps and RIFE makes 36 on ComfyUI. */
  fps: 24 | 30 | 36
  format: ExportFormat
  quality: number
  download: boolean
  /** The titles drawn by the browser at the export size (spec §4.3); absent = none. */
  titles?: TitleImage[]
  /** Finishing (spec §7 Export): Upscale 1.5× on ComfyUI after the pass; Sharpen and Film grain inside it. */
  finish?: { upscale: boolean; sharpen: boolean; grain: boolean }
}

/** One title as the browser drew it: a PNG of its box (base64) and where the box sits in the frame, in pixels. */
export interface TitleImage { clipId: string; x: number; y: number; png: string }

/**
 * ComfyUI's finishing holds every frame in memory as float32 RGB (12 bytes a pixel): the export's frames as it loads
 * them, RIFE's 36 fps output, the upscale's 1.5× frames. This much of them is allowed at once (a 15 s H3 clip at ~1 MP
 * with RIFE, Generate Video's own case, is ~11 GB); a longer export is finished in chunks of this size (part 7).
 */
export const FINISH_MAX_BYTES = 16e9

/**
 * The longest stretch ComfyUI finishes at once at this size and pass frame rate, in whole seconds (a chunk), at least 1.
 * It holds every node's frames: the pass, RIFE's, the upscale's, a copy each for sharpen and grain, and with RIFE the
 * copy `ImageFromBatch` makes when a chunk drops its overlap (part 7 review).
 */
export function finishMaxSec(size: { width: number; height: number }, passFps: number, post: { rife: boolean; upscale: boolean; sharpen?: boolean; grain?: boolean }): number {
  const finished = (post.rife ? 36 : passFps) * (post.upscale ? 2.25 : 1)
  const copies = [post.upscale, post.sharpen, post.grain, post.rife].filter(Boolean).length
  const framesPerSec = passFps + (post.rife ? 36 : 0) + copies * finished
  return Math.max(1, Math.floor(FINISH_MAX_BYTES / (12 * size.width * size.height * framesPerSec)))
}

/**
 * At most this many titles, each PNG at most 4 MB, and all of them 9 million characters as sent (base64: a third more
 * than their bytes). The request must stay under the 10 MB a proxied body is cut at; counted in bytes, 7.5 MB of
 * titles already crossed it and the cut request read as an unknown preset.
 */
export const MAX_TITLES = 64
const MAX_TITLE_BYTES = 4_000_000
const MAX_TITLES_CHARS = 9_000_000
const PNG_HEAD = 'iVBORw0KGgo' // base64 of the PNG signature

/** The titles a browser sent, checked; an error for anything that is not a list of placed PNGs within the limits. */
export function parseTitleImages(raw: unknown): { titles?: TitleImage[] } | { error: string } {
  if (raw === undefined) return {}
  if (!Array.isArray(raw) || raw.length > MAX_TITLES) return { error: `At most ${MAX_TITLES} titles` }
  let total = 0
  const titles: TitleImage[] = []
  for (const t of raw as Record<string, unknown>[]) {
    if (typeof t?.clipId !== 'string' || !/^[\w-]{1,64}$/.test(t.clipId)) return { error: 'A title has no id' }
    if (!Number.isInteger(t.x) || !Number.isInteger(t.y) || (t.x as number) < 0 || (t.y as number) < 0) return { error: 'A title has no place' }
    if (typeof t.png !== 'string' || !t.png.startsWith(PNG_HEAD)) return { error: 'A title is not a PNG' }
    const bytes = Math.floor((t.png.length * 3) / 4)
    total += t.png.length
    if (bytes > MAX_TITLE_BYTES || total > MAX_TITLES_CHARS) return { error: 'The titles are too big to export' }
    titles.push({ clipId: t.clipId, x: t.x as number, y: t.y as number, png: t.png })
  }
  return { titles }
}

const HEIGHTS = [720, 1080, 2160]
/** The editor's frame rates: an export's, and the only ones a project document may carry (`migrate.ts`). */
export const FPS = [24, 30, 36]
const FORMATS: ExportFormat[] = ['mp4', 'webm', 'gif', 'prores']

/** The export request a browser sent, checked field by field; the export never changes the picture's shape. */
export function parseExportRequest(body: unknown, shape: ProjectShape): { request: ExportRequest } | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>
  const preset = EXPORT_PRESETS.find((p) => p.id === b.presetId)
  if (!preset) return { error: 'Unknown export preset' }
  if (!HEIGHTS.includes(b.height as number)) return { error: 'Size must be 720p, 1080p or 4K' }
  if (!FPS.includes(b.fps as number)) return { error: 'Frame rate must be 24, 30 or 36' }
  if (!FORMATS.includes(b.format as ExportFormat)) return { error: 'Unknown file type' }
  if (typeof b.quality !== 'number' || !(b.quality >= 0 && b.quality <= 100)) return { error: 'Quality must be 0 to 100' }
  if (preset.shape && preset.shape !== shape) return { error: `Switch the project to ${preset.shape} first` }
  const t = parseTitleImages(b.titles)
  if ('error' in t) return t
  const f = b.finish as Record<string, unknown> | undefined
  if (f !== undefined && (typeof f !== 'object' || f === null || !['upscale', 'sharpen', 'grain'].every((k) => typeof f[k] === 'boolean'))) {
    return { error: 'Unknown finishing' }
  }
  // ComfyUI saves an h264 MP4 (Smoother motion and Upscale run there); Upscale from 4K would be 5760×3240.
  if ((b.fps === 36 || f?.upscale) && b.format !== 'mp4') return { error: 'Smoother motion and Upscale make MP4 files' }
  if (f?.upscale && b.height === 2160) return { error: 'Upscale is for 720p and 1080p' }
  return {
    request: {
      presetId: preset.id, height: b.height as ExportRequest['height'], fps: b.fps as ExportRequest['fps'],
      format: b.format as ExportFormat, quality: b.quality, download: b.download === true,
      ...(t.titles ? { titles: t.titles } : {}),
      ...(f ? { finish: { upscale: f.upscale as boolean, sharpen: f.sharpen as boolean, grain: f.grain as boolean } } : {}),
    },
  }
}
