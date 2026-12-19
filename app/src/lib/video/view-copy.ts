import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'

/**
 * Edit Video's viewing copy: a light H.264 file a browser can play, for a clip it cannot (an HEVC phone .mov). No `-r`
 * or other timing change, so a time on the copy is the same time in the original.
 */
export function buildViewCopyArgs(input: string, out: string): string[] {
  return ['-v', 'error', '-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0?', '-vf', "scale=-2:'min(720,ih)'",
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k',
    '-movflags', '+faststart', out]
}

/** A stable name for the clip's copy: a revisit reuses it, an edited file (new size or mtime) gets its own. */
export function viewCopyName(ref: { filename: string; subfolder: string; type: string }, size: number, mtimeMs: number): string {
  const key = JSON.stringify([ref.type, ref.subfolder, ref.filename, size, mtimeMs])
  return createHash('sha1').update(key).digest('hex').slice(0, 16) + '.mp4'
}

/** A viewing copy nobody asked for in this long is deleted when the next one is made. */
export const VIEW_COPY_MAX_AGE_MS = 7 * 24 * 3600_000

/**
 * Deletes the files directly in `dir` (the `edit-video-view/` folder, nothing else) last touched before `maxAgeMs`
 * ago. A reused copy has its mtime refreshed by the route, so age means "unused", and a copy being written is fresh.
 * A file that cannot go (Windows: open in a player) stays for the next round.
 */
export function pruneViewCopies(dir: string, maxAgeMs = VIEW_COPY_MAX_AGE_MS, now = Date.now()): void {
  let names: string[]
  try { names = fs.readdirSync(dir) } catch { return }
  for (const name of names) {
    const p = path.join(dir, name)
    try {
      const st = fs.statSync(p)
      if (st.isFile() && now - st.mtimeMs > maxAgeMs) fs.rmSync(p)
    } catch { /* gone or busy: next round */ }
  }
}
