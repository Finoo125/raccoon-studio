import path from 'path'
import { randomUUID } from 'crypto'
import type { AssetKind, MovieAsset } from '@/types/movie'
import { displaySize, probeMedia } from './ffprobe'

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
 * for a phone clip), read by ffprobe. The preview places frames by this size, as ffmpeg does.
 */
export async function buildAsset(filePath: string, source: MovieAsset['source']): Promise<MovieAsset | null> {
  const filename = path.basename(filePath)
  const kind = kindOf(filename)
  if (!kind) return null
  const probe = await probeMedia(filePath)
  return {
    id: randomUUID(),
    kind,
    source,
    path: filePath,
    filename,
    durationSec: kind === 'image' ? 0 : probe.durationSec,
    ...displaySize(probe),
    ...(kind === 'video' && probe.fps ? { fps: Number(probe.fps.toFixed(3)) } : {}),
    hasAudio: kind !== 'image' && probe.hasAudio,
  }
}
