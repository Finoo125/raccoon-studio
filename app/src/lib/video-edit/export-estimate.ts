import { crfFor, type ExportFormat } from './export-presets'

/**
 * Seconds of work per second of video at 720p (warm, the dev box's 5090): the ffmpeg pass, and ComfyUI's finishing with
 * the last encode (2026-12-19, 20 s films at 720p and 1080p: 1.22–1.31, 1.20–1.24, both 2.46–2.49); bigger exports cost
 * more by their pixels. Only an estimate: a first run of a session also loads models (~16 s).
 */
export const PASS_SEC_PER_SEC = 0.13
export const RIFE_SEC_PER_SEC = 1.25
export const UPSCALE_SEC_PER_SEC = 1.25

/**
 * The export's file size (`mb`) and how long it takes (`sec`, the ffmpeg pass plus any finishing). The size is anchored
 * on YouTube's 8 Mbps for 1080p at the default quality (72 → CRF 20), scaled by picture area and by CRF (about ×2 per 6
 * steps, x264's rule of thumb); GIF and ProRes have their own rates (a 480 px, 12 fps GIF runs about 1.5 MB a second
 * whatever the size setting; ProRes 422 HQ about 220 Mbps at 1080p). `look` (Sharpen or Film grain) and `nvenc` each
 * make a bigger file at the same quality (measured 2026-12-19: ×1.3 and ×1.4); 36 fps and the upscale by their pixels.
 */
export function estimateExport(durationSec: number, size: { width: number; height: number }, quality: number, format: ExportFormat,
  finish: { rife: boolean; upscale: boolean; look?: boolean; nvenc?: boolean } = { rife: false, upscale: false }): { mb: number; sec: number } {
  // The output's own pixels (a 1:1 1080 export is 1080 x 1080), as the finishing tiles count them.
  const px720 = (size.width * size.height) / (1280 * 720)
  const work = PASS_SEC_PER_SEC + (finish.rife ? RIFE_SEC_PER_SEC : 0) + (finish.upscale ? UPSCALE_SEC_PER_SEC : 0)
  const sec = Math.max(1, Math.round(work * durationSec * px720))
  const area = (size.width * size.height) / (1920 * 1080)
  const audioMbps = format === 'gif' ? 0 : format === 'prores' ? 1.5 : 0.192
  let videoMbps: number
  if (format === 'gif') videoMbps = 12
  else if (format === 'prores') videoMbps = 220 * area
  else {
    videoMbps = 8 * area * 2 ** ((crfFor(72) - crfFor(quality)) / 6) * (format === 'webm' ? 0.8 : 1)
      * (finish.rife ? 1.5 : 1) * (finish.upscale ? 2.25 : 1) * (finish.look ? 1.3 : 1) * (finish.nvenc ? 1.4 : 1)
  }
  return { mb: Math.round(((videoMbps + audioMbps) * durationSec) / 8 * 10) / 10, sec }
}
