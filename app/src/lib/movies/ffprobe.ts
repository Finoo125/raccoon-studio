import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { promisify } from 'util'
import { ffprobeBin, friendlyFfmpegError } from './ffmpeg-bin'

const execFileAsync = promisify(execFile)

export interface ProbeResult {
  durationSec: number
  /** The video stream's own duration — the container's can include audio overhang. */
  videoDurationSec: number
  /** CODED size: a portrait phone clip reports 1920×1080 here, see `rotation`. */
  width?: number
  height?: number
  /** Display rotation in degrees (Display Matrix or the legacy `rotate` tag), 0 when none. */
  rotation: number
  hasAudio: boolean
  hasVideo: boolean
  /** The video stream's average frame rate; undefined when ffprobe gives none (`0/0`). */
  fps?: number
}

type ProbeJson = {
  format?: { duration?: string }
  streams?: Array<{
    codec_type?: string; width?: number; height?: number; duration?: string; avg_frame_rate?: string
    side_data_list?: Array<{ rotation?: number }>; tags?: { rotate?: string }
  }>
  /** A picture's first frame (`probeMedia` asks for it): ffmpeg puts a photo's EXIF orientation in its side data. */
  frames?: Array<{ side_data_list?: Array<{ rotation?: number }> }>
}

/** The fields we read off `ffprobe -show_format -show_streams` JSON. */
export function parseProbe(data: ProbeJson): ProbeResult {
  const streams = data.streams ?? []
  const video = streams.find((s) => s.codec_type === 'video')
  const audio = streams.find((s) => s.codec_type === 'audio')
  const durationSec = parseFloat(data.format?.duration ?? video?.duration ?? audio?.duration ?? '0') || 0
  const [num, den] = (video?.avg_frame_rate ?? '').split('/').map(Number)
  const turn = (list?: Array<{ rotation?: number }>) => list?.find((d) => typeof d.rotation === 'number')?.rotation
  const matrix = turn(video?.side_data_list) ?? turn(data.frames?.[0]?.side_data_list)
  return {
    durationSec,
    videoDurationSec: parseFloat(video?.duration ?? '') || durationSec,
    width: video?.width,
    height: video?.height,
    rotation: matrix ?? (parseFloat(video?.tags?.rotate ?? '') || 0),
    hasAudio: Boolean(audio),
    hasVideo: Boolean(video),
    fps: den > 0 && num > 0 ? num / den : undefined,
  }
}

/** The size a player shows: a portrait phone clip is stored 1920×1080 with a ±90° matrix and plays 1080×1920. */
export function displaySize(p: ProbeResult): { width?: number; height?: number } {
  return Math.abs(p.rotation) % 180 === 90 ? { width: p.height, height: p.width } : { width: p.width, height: p.height }
}

type Exec = (bin: string, args: string[]) => Promise<{ stdout: string }>

const PICTURE = /\.(png|jpe?g|webp|gif|bmp)$/i
const SOUND = /\.(mp3|wav|flac|ogg|m4a|aac)$/i

/**
 * Why a file could not be probed, in one plain line: execFile's own message is the whole command line with the file's
 * full path (B-47). ENOENT (no ffprobe) keeps its hint.
 */
function probeProblem(e: unknown, bin: string, filePath: string): string {
  const stderr = (e as { stderr?: unknown } | null)?.stderr
  if (typeof stderr !== 'string' || !stderr.trim()) return friendlyFfmpegError(e, bin)
  const name = /^https?:/i.test(filePath) ? new URL(filePath).searchParams.get('filename') ?? 'This file' : path.basename(filePath)
  if (/Invalid data found|moov atom not found/i.test(stderr)) {
    const kind = PICTURE.test(name) ? 'a picture' : SOUND.test(name) ? 'a sound' : 'a video'
    return `${name} is not ${kind} this studio can read`
  }
  const last = stderr.trim().split(/\r?\n/).pop()!
  return `${name} could not be read: ${last.replace(`${filePath}: `, '')}`
}

/**
 * Answers by file, kept while the file is unchanged (its time and size): the timeline asks for the same file's strip
 * and peaks on every zoom step. ponytail: one entry per file probed in this process, never trimmed (a few hundred
 * bytes each).
 */
const probed = new Map<string, { stamp: string; result: Promise<ProbeResult> }>()

/** `exec`: how ffprobe runs (a test hands in its own). */
export async function probeMedia(filePath: string, exec: Exec = execFileAsync): Promise<ProbeResult> {
  let stamp = ''
  try {
    const st = fs.statSync(filePath)
    stamp = `${st.mtimeMs}:${st.size}`
  } catch { /* not on disk: ffprobe says why */ }
  const have = stamp ? probed.get(filePath) : undefined
  if (have?.stamp === stamp) return have.result
  const result = (async () => {
    const bin = ffprobeBin()
    let stdout: string
    try {
      // A photo's EXIF orientation is on its first frame, not its stream (ffmpeg and the browser both draw it upright).
      const frame = PICTURE.test(filePath) ? ['-show_frames', '-read_intervals', '%+#1'] : []
      ;({ stdout } = await exec(bin, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', ...frame, filePath]))
    } catch (e) {
      throw new Error(probeProblem(e, bin, filePath))
    }
    return parseProbe(JSON.parse(stdout) as ProbeJson)
  })()
  if (stamp) {
    probed.set(filePath, { stamp, result })
    result.catch(() => probed.delete(filePath)) // a failed probe is asked again
  }
  return result
}

/** The time of every picture and sound packet from `fromSec` on (read from the file, nothing is decoded). */
async function packetTimes(filePath: string, fromSec: number): Promise<{ video: number; any: number }> {
  const { stdout } = await execFileAsync(ffprobeBin(), ['-v', 'error', ...(fromSec > 0 ? ['-read_intervals', `${fromSec}%`] : []),
    '-show_entries', 'packet=codec_type,pts_time,duration_time', '-of', 'csv=p=0', filePath], { maxBuffer: 1 << 28, windowsHide: true })
  const last = { video: 0, any: 0 }
  for (const line of stdout.split('\n')) {
    const [type, pts, duration] = line.split(',')
    const at = parseFloat(pts)
    if ((type !== 'video' && type !== 'audio') || !Number.isFinite(at)) continue
    // The picture ends at its last packet's start: in a cut-off file that packet is the half one.
    if (type === 'video') last.video = Math.max(last.video, at)
    last.any = Math.max(last.any, at + (parseFloat(duration) || 0))
  }
  return last
}

const readable = new WeakMap<ProbeResult, Promise<number>>()

/**
 * How much of a clip can really be read, in seconds (B-45): a file cut off while it was copied still names its whole
 * length in its header. Only its last second is looked at (~0.1 s, whatever its length); when nothing is there, the
 * whole file's packets are read once to find where it ends. A check that fails takes the header's word.
 */
export function readableSec(filePath: string, probe: ProbeResult): Promise<number> {
  const whole = probe.durationSec
  let have = readable.get(probe)
  if (!have) {
    const reaches = (t: { any: number }) => t.any >= whole - 1
    have = !probe.hasVideo || whole <= 1 ? Promise.resolve(whole) : (async () => {
      if (reaches(await packetTimes(filePath, whole - 1))) return whole
      const all = await packetTimes(filePath, 0)
      return reaches(all) ? whole : all.video
    })().catch(() => whole)
    readable.set(probe, have)
  }
  return have
}
