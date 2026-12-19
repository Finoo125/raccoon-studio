import { spawn } from 'child_process'
import { ffmpegBin, friendlyFfmpegError } from './ffmpeg-bin'

/** Run ffmpeg to the end; rejects with its last lines (or why it could not start). `signal` ends it. */
export function runFfmpeg(args: string[], signal?: AbortSignal): Promise<void> {
  const bin = ffmpegBin()
  return new Promise((resolve, reject) => {
    let err = ''
    let p: ReturnType<typeof spawn>
    try {
      p = spawn(bin, ['-v', 'error', ...args], signal ? { signal } : {})
    } catch (e) {
      return reject(new Error(friendlyFfmpegError(e, bin)))
    }
    p.stderr?.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000) })
    p.on('error', (e) => reject(new Error(friendlyFfmpegError(e, bin))))
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `ffmpeg stopped (${code})`))))
  })
}
