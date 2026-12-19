import path from 'path'
import { randomUUID } from 'crypto'
import type { AssetKind, MovieAsset } from '@/types/movie'
import { displaySize, probeMedia, readableSec } from './ffprobe'

const VIDEO_EXT = /\.(mp4|webm|mov|mkv|m4v)$/i
const AUDIO_EXT = /\.(mp3|wav|flac|ogg|m4a|aac)$/i
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i

export function kindOf(filename: string): AssetKind | null {
  if (VIDEO_EXT.test(filename)) return 'video'
  if (AUDIO_EXT.test(filename)) return 'audio'
  if (IMAGE_EXT.test(filename)) return 'image'
  return null
}

/**
 * A project asset for a file on disk: its kind, length, sound and the size a player shows (pictures included, upright
 * for a phone clip), read by ffprobe. The preview places frames by this size, as ffmpeg does. A cut-off clip is as long
 * as what can be read of it (`cutOffNotice` says so).
 */
export async function buildAsset(filePath: string, source: MovieAsset['source']): Promise<MovieAsset | null> {
  const filename = path.basename(filePath)
  const kind = kindOf(filename)
  if (!kind) return null
  const probe = await probeMedia(filePath)
  const durationSec = kind === 'video' ? await readableSec(filePath, probe) : probe.durationSec
  if (kind === 'video' && probe.durationSec > 0 && !(durationSec > 0)) throw new Error(`${filename} is cut off: nothing in it can be read`)
  return {
    id: randomUUID(),
    kind,
    source,
    path: filePath,
    filename,
    durationSec: kind === 'image' ? 0 : durationSec,
    ...displaySize(probe),
    ...(kind === 'video' && probe.fps ? { fps: Number(probe.fps.toFixed(3)) } : {}),
    hasAudio: kind !== 'image' && probe.hasAudio,
  }
}

/** What to tell someone whose clip `buildAsset` took shorter than its header says, or undefined. */
export async function cutOffNotice(asset: MovieAsset, name: string): Promise<string | undefined> {
  if (asset.kind !== 'video') return undefined
  const { durationSec } = await probeMedia(asset.path)
  if (asset.durationSec >= durationSec) return undefined
  return `${name} is cut off: only the first ${asset.durationSec.toFixed(1)} of its ${durationSec.toFixed(1)} seconds can be read`
}
