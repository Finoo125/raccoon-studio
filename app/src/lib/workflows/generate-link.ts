import { getWorkflow } from '@/lib/workflows'
import { PAGE_PATH, pageOf, type ImagePage } from './preset-families'

/**
 * The preset a /generate link only switches to, or null. Such a link (`?workflow=`, optionally
 * with a gallery Edit `?ref=`) restores the saved session first and then switches preset, so it
 * never wipes the user's prompt, LoRAs or negative. A link carrying settings (prompt, negative,
 * seed, LoRAs — "Send to Generate", Start here's first picture) replaces the session instead.
 */
export function presetOnlyLink(q: URLSearchParams): string | null {
  const wf = q.get('workflow')
  if (!wf) return null
  if (q.get('ref')) return wf
  return ['prompt', 'negative', 'seed', 'loras'].some((k) => q.get(k)) ? null : wf
}

/**
 * Edit Image with `imageUrl` as picture 1 — the gallery's "Edit this picture" and
 * the canvas's. A plain edit keeps whichever edit model the user has open; the
 * character sheet names Qwen, the one edit model that makes sheets.
 */
export function editHref(imageUrl: string, chip?: 'sheet'): string {
  const q = new URLSearchParams(chip ? { workflow: 'qwen21-edit', ref: imageUrl, chip } : { ref: imageUrl })
  return `${PAGE_PATH.edit}?${q}`
}

/**
 * Edit Video's "Edit the first frame" (spec 2026-11-30 part 3): Edit Image on the clip's frame, naming the clip so
 * Edit Image can stamp the frame it uploads (lib/generation/frame-origin.ts) and offer "Use in Edit Video".
 */
export function frameEditHref(imageUrl: string, clip: string): string {
  return `${PAGE_PATH.edit}?${new URLSearchParams({ ref: imageUrl, clip })}`
}

/**
 * Where a link opened on the wrong picture page belongs, or null: an old
 * `/generate?workflow=qwen21-edit&ref=…` (bookmarks, links sent before the Edit
 * page existed) goes to Edit Image with its query intact, and the reverse.
 */
export function wrongPageLink(page: ImagePage, q: URLSearchParams): string | null {
  const wf = q.get('workflow')
  if (!wf || !getWorkflow(wf)) return null
  const target = pageOf(wf)
  return target === page ? null : `${PAGE_PATH[target]}?${q}`
}
