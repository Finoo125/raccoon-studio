import fs from 'fs'
import path from 'path'
import { getComfyUIDir } from '@/lib/comfyui/server-state'
import { getSettings } from '@/lib/settings/settings'

/**
 * Where a clip lives on disk, by ComfyUI's own addressing (`type`, `subfolder`,
 * `filename`). Server-only. The app reads clips itself wherever it can (playing,
 * probing, cutting) instead of asking ComfyUI's `/view`: that needs a running
 * ComfyUI, and on Windows it stalls for everyone once two clips are half-read
 * (`serveVideoFile`).
 */
export function clipRoot(type: 'input' | 'output'): string | null {
  if (type === 'output') return process.env.COMFYUI_OUTPUT_DIR ? path.resolve(process.env.COMFYUI_OUTPUT_DIR) : null
  const comfy = getComfyUIDir()
  return comfy ? path.resolve(comfy, 'input') : null
}

/** The clip's path inside its folder; null when the folder is not known or the path climbs out of it. */
export function clipPath(type: 'input' | 'output', subfolder: string, filename: string): string | null {
  const root = clipRoot(type)
  if (!root || !filename) return null
  const file = path.resolve(root, subfolder, filename)
  return file.startsWith(root + path.sep) ? file : null
}

export interface ClipRef { filename: string; subfolder: string; type: 'input' | 'output' }

/**
 * A clip named in a route's JSON body, for ffmpeg: `file` is its path when it is on this disk, `input` that path or
 * ComfyUI's own `/view` URL. Every path segment of both, either separator: a `..` anywhere is refused (400, with the
 * route's own `usage` text) before a command line is built. A Gallery clip whose folder is known but whose file is
 * missing is 404. Shared by the first-frame, frame and view-copy routes.
 */
export function resolveClip(body: unknown, usage: string):
  { ref: ClipRef; file: string | null; input: string } | { error: string; status: 400 | 404 } {
  const { filename, subfolder = '', type } = (body ?? {}) as { filename?: unknown; subfolder?: unknown; type?: unknown }
  if (!filename || typeof filename !== 'string' || typeof subfolder !== 'string' || (type !== 'input' && type !== 'output')
    || `${subfolder}/${filename}`.split(/[\\/]/).some((p) => p === '..')) {
    return { error: usage, status: 400 }
  }
  const guess = clipPath(type, subfolder, filename)
  const file = guess && fs.existsSync(guess) ? guess : null
  if (!file && guess && type === 'output') return { error: 'This clip is gone from the Gallery.', status: 404 }
  const input = file ?? `${getSettings().comfyuiBaseUrl.replace(/\/$/, '')}/view?${new URLSearchParams({ filename, subfolder, type })}`
  return { ref: { filename, subfolder, type }, file, input }
}
