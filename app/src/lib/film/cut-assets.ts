import fs from 'fs'
import path from 'path'
import type { MovieAsset } from '@/types/movie'
import { buildAsset } from '@/lib/movies/media-asset'
import { clipPath } from '@/lib/video/clip-root'
import { isFeatureUnlocked } from '@/lib/addons/entitlement'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'
import { cutFiles, type CutRequest } from './cut'

export type CutAssets = { assetOf: (file: string) => MovieAsset } | { missing: string[] }

/**
 * Every take of a cut request probed as a project asset (8 at a time), or the files that are not in ComfyUI's output
 * folder. A file the project already has is reported too when it is gone: Film Studio answers the 409 by uploading its own
 * copy, which `updateCut` puts under the same asset. `have`: the project's assets; a file it already has is not probed again.
 */
export async function cutAssets(req: CutRequest, have: MovieAsset[] = []): Promise<CutAssets> {
  const known = new Map(have.map((a) => [a.path, a]))
  const files = cutFiles(req)
  const abs = new Map(files.map((f) => [f, clipPath('output', path.posix.dirname(f) === '.' ? '' : path.posix.dirname(f), path.posix.basename(f))]))
  const missing = files.filter((f) => { const a = abs.get(f); return !a || !fs.existsSync(a) })
  if (missing.length) return { missing }
  const built = new Map<string, MovieAsset>()
  const todo = files.filter((f) => !known.has(abs.get(f)!))
  for (let i = 0; i < todo.length; i += 8) {
    await Promise.all(todo.slice(i, i + 8).map(async (f) => {
      const a = await buildAsset(abs.get(f)!, 'gallery')
      if (a) built.set(f, a)
    }))
  }
  const bad = todo.filter((f) => !built.has(f))
  if (bad.length) return { missing: bad }
  return { assetOf: (f) => ({ ...(built.get(f) ?? known.get(abs.get(f)!)!), id: crypto.randomUUID() }) }
}

/** The Film API's cuts need Video Editing. */
export const videoEditingUnlocked = () => isFeatureUnlocked(VIDEO_EDITING_UNLOCK)
