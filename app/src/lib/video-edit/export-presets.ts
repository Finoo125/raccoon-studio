import type { ProjectShape } from '@/types/movie'

export type ExportFormat = 'mp4' | 'webm' | 'gif' | 'prores'
export type VideoEncoder = 'libx264' | 'h264_nvenc'

export interface ExportPreset {
  id: 'project' | 'youtube' | 'reels' | 'square' | 'gif' | 'keep'
  label: string
  /** null = the project's own shape. A different shape asks to switch the project first (the export never reshapes). */
  shape: ProjectShape | null
  /** null = the project's frame rate. */
  fps: number | null
  format: ExportFormat
}

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'project', label: 'As the project', shape: null, fps: null, format: 'mp4' },
  { id: 'youtube', label: 'YouTube', shape: '16:9', fps: 30, format: 'mp4' },
  { id: 'reels', label: 'Reels / TikTok', shape: '9:16', fps: 30, format: 'mp4' },
  { id: 'square', label: 'Square post', shape: '1:1', fps: 30, format: 'mp4' },
  { id: 'gif', label: 'GIF', shape: null, fps: null, format: 'gif' },
  { id: 'keep', label: 'Keep editing', shape: null, fps: null, format: 'prores' },
]

const RATIO: Record<ProjectShape, number> = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5 }
const even = (n: number) => Math.round(n / 2) * 2

/** The output size for a shape at "720p / 1080p / 4K": the number is the picture's shorter side. */
export function exportSize(shape: ProjectShape, height: 720 | 1080 | 2160): { width: number; height: number } {
  const r = RATIO[shape]
  return r >= 1 ? { width: even(height * r), height } : { width: height, height: even(height / r) }
}

export const EXPORT_EXT: Record<ExportFormat, string> = { mp4: 'mp4', webm: 'webm', gif: 'gif', prores: 'mov' }

/** Whether the Gallery lists an export of this type: it lists videos its player can play, and a GIF is not one. */
export const listedInGallery = (format: ExportFormat): boolean => format !== 'gif'

/** The quality slider (0..100, 100 = best) as a constant-quality value, 30 → 16: x264's CRF and NVENC's CQ share it. */
export function crfFor(quality: number): number {
  const q = Math.min(100, Math.max(0, quality))
  return Math.round(30 - (q / 100) * 14)
}
