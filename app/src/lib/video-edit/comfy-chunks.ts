import { spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { randomUUID } from 'crypto'
import { ffmpegBin } from '@/lib/movies/ffmpeg-bin'

/**
 * ComfyUI holds every frame of a job in memory, so long finishing and Smooth slow motion run in chunks (spec part 7, D1).
 * `ratio` is RIFE's output frames per input frame (null: no RIFE). With RIFE each chunk but the last loads one frame more
 * (the next chunk's first, so its last in-between frames have something to interpolate towards) and keeps the frames
 * that bring the whole to `round(end × ratio)` (`keep`), so a fraction never accumulates (at most half a frame off).
 * Chunks are even: the export's 24 → 36 (1.5) then keeps exactly 3 of every 2, and the joined result is the one-pass
 * result (Results #29).
 */
export interface Chunk { skip: number; cap: number; keep: number | null }

export function chunkPlan(frames: number, maxFrames: number, ratio: number | null): Chunk[] {
  // A probe that read no frames: the whole file as one chunk (none made nothing, then failed to join).
  if (frames <= 0) return [{ skip: 0, cap: 0, keep: null }]
  const len = Math.max(2, Math.floor(maxFrames / 2) * 2)
  const out: Chunk[] = []
  for (let skip = 0; skip < frames; skip += len) {
    const n = Math.min(len, frames - skip)
    const last = skip + n >= frames
    out.push(ratio && !last ? { skip, cap: n + 1, keep: Math.round((skip + n) * ratio) - Math.round(skip * ratio) } : { skip, cap: n, keep: null })
  }
  return out
}

/**
 * A chunk as a time slice (core "Video Slice"): half a frame of margin each side, so rounding never adds or drops one.
 * The last reads to the end (duration 0): its length came from the probe, and a probe one frame short dropped one.
 */
export function sliceTimes(c: Chunk, fps: number, last = false): { startSec: number; durationSec: number } {
  return { startSec: c.skip === 0 ? 0 : (c.skip - 0.5) / fps, durationSec: last ? 0 : c.cap / fps }
}

/** Join clips made with the same encoding, in order, without encoding again (ffmpeg's concat demuxer). */
export function concatClips(files: string[], out: string): Promise<void> {
  const list = path.join(os.tmpdir(), `raccoon-join-${randomUUID()}.txt`)
  // The concat list's own quoting: a ' in a path is closed, escaped and reopened.
  fs.writeFileSync(list, files.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'))
  return new Promise<void>((resolve, reject) => {
    const p = spawn(ffmpegBin(), ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out])
    let err = ''
    p.stderr?.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000) })
    p.on('error', reject)
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`The finished parts could not be joined: ${err.trim()}`))))
  }).finally(() => fs.rmSync(list, { force: true }))
}
