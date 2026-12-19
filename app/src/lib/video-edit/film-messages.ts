import path from 'path'
import { isEmbedded } from '@/lib/embed'

/**
 * What the Video Editing page's film layout tells Raccoon Film Studio's panel (light editor spec §4.4): Back to film,
 * an export finished (its file output-relative, as the Film API speaks), or a shot to show on the story map.
 */
export type FilmEditorMessage = { film: 'done' } | { film: 'exported'; path: string; durationSec?: number } | { film: 'shot'; node: string; map: boolean }

/** `'*'` reaches Film Studio only: the CSP `frame-ancestors` (next.config.ts) lets no other site frame Raccoon. */
export function postToFilm(m: FilmEditorMessage): void {
  if (isEmbedded()) window.parent.postMessage(m, '*')
}

/** A file under ComfyUI's output folder as the Film API names it (forward slashes); null outside it. */
export function outputRelative(abs: string, root: string | null): string | null {
  if (!root) return null
  const rel = path.relative(root, abs)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/')
}

/** Why the cut is not saved yet, for the patron; null once it is. */
export function unsavedReason(sync: { dirty: boolean; failed: boolean; conflict: boolean }): string | null {
  if (sync.conflict) return 'Changed in another window: choose which to keep before going back'
  if (sync.failed || sync.dirty) return 'Not saved yet: try again in a moment'
  return null
}

/**
 * Leave for Film Studio (Back to film, a shot on the map, another take): its panel takes the frame away at once, so the
 * cut is saved first, and only a saved cut leaves. The reason it did not, or null once posted.
 */
export async function leaveToFilm(
  m: FilmEditorMessage, flush: () => Promise<void>, unsaved: () => string | null, post: (m: FilmEditorMessage) => void = postToFilm,
): Promise<string | null> {
  try { await flush() } catch { return 'Not saved yet: try again in a moment' }
  const why = unsaved()
  if (!why) post(m)
  return why
}

/**
 * Whether the Export dialog follows the project's export: while open, and in Film Studio's frame (`notify`: it waits to
 * hear) also closed while one runs, so an export left running is still told when it ends.
 */
export const followsExport = (open: boolean, notify: boolean, running: boolean) => open || (notify && running)
