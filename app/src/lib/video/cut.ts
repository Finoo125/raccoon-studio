import { H3_EDIT_MAX_FRAMES, h3EditFrames } from '@/lib/workflows/minimax-h3'

/** Frames a cut keeps: the request snapped down to H3's 17k+5 grid, at most 362; null under 5. */
export const cutLength = (frames: number): number | null => h3EditFrames(Math.min(frames, H3_EDIT_MAX_FRAMES))

/**
 * Edit Video's Cut: a part of a clip, re-encoded at 24 fps (the rate every edit
 * loads at) with its own size and sound. ffmpeg's autorotate stays on, so a
 * portrait phone clip comes out upright with no rotation matrix; the scale makes
 * the size even for h264. `-frames:v` and `-t` together keep picture and sound
 * the same length. A clip with no sound simply has no audio stream out.
 */
export function buildCutArgs(inputUrl: string, startSec: number, frames: number, outPath: string): string[] {
  return [
    '-y', '-ss', startSec.toFixed(3), '-i', inputUrl, '-frames:v', String(frames), '-t', (frames / 24).toFixed(6), '-r', '24',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '14', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outPath,
  ]
}

/** Where a cut lands in the gallery: the Edit Video tools folder, by day, like a render. */
export function cutOutputName(now: Date): { subfolder: string; filename: string } {
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return {
    subfolder: `video/EditVideo/${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`,
    filename: `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}-Cut_${p(now.getMilliseconds(), 3)}.mp4`,
  }
}
