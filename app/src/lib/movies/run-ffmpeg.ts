import { spawn } from 'child_process'
import { ffmpegBin, friendlyFfmpegError } from './ffmpeg-bin'

const CHECK_MS = 60_000
/** Checks in a row without progress: ten minutes. Checks, not a clock: a PC that slept through them is not a hung ffmpeg. */
const STALLED_CHECKS = 10

/**
 * Run ffmpeg to the end; rejects with its last lines (or why it could not start). `signal` ends it. A run may take as
 * long as it needs, but one that stops moving (no new frame, byte or second for ten minutes) is killed and fails.
 */
export function runFfmpeg(args: string[], signal?: AbortSignal): Promise<void> {
  const bin = ffmpegBin()
  return new Promise((resolve, reject) => {
    let err = ''
    let report = ''
    let at = ''
    let still = 0
    let p: ReturnType<typeof spawn>
    try {
      p = spawn(bin, ['-v', 'error', '-progress', 'pipe:1', ...args], signal ? { signal } : {})
    } catch (e) {
      return reject(new Error(friendlyFfmpegError(e, bin)))
    }
    // ffmpeg reports twice a second even while it hangs, so what counts is whether its position moves.
    p.stdout?.on('data', (d: Buffer) => { report = (report + d.toString()).slice(-1000) })
    const watch = setInterval(() => {
      const now = (report.match(/^(?:frame|total_size|out_time_us)=.*$/gm) ?? []).slice(-3).join()
      still = now === at ? still + 1 : 0
      at = now
      if (still < STALLED_CHECKS) return
      clearInterval(watch)
      err = `ffmpeg stopped making progress for ${(STALLED_CHECKS * CHECK_MS) / 60_000} minutes and was ended`
      p.kill('SIGKILL')
    }, CHECK_MS)
    p.stderr?.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000) })
    p.on('error', (e) => { clearInterval(watch); reject(new Error(friendlyFfmpegError(e, bin))) })
    p.on('close', (code) => {
      clearInterval(watch)
      if (code === 0) resolve()
      else reject(new Error(err.trim() || `ffmpeg stopped (${code})`))
    })
  })
}
