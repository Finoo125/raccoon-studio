import type { GalleryImage } from '@/types/gallery'

export interface GalleryFolder {
  /** Stable grouping key — the on-disk date-folder name (e.g. "2026-06-12"). */
  key: string
  /** Human-friendly label for display (friendly date, or the raw key). */
  label: string
  /** Number of images in this folder (within the current filter scope). */
  count: number
  /** The newest item in the folder, shown as the folder cover. */
  cover: GalleryImage
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * The date-folder a gallery image belongs to. Images are stored under
 * `images/<preset>/<date>/`, so the date is the segment after the preset. When
 * that segment is missing we fall back to the image's createdAt day so every
 * image still lands in some folder.
 */
export function dateKeyOf(img: GalleryImage): string {
  const parts = img.subfolder.split('/').filter(Boolean)
  const last = parts[parts.length - 1]
  // A bare `images/<preset>` has only two segments — no date folder.
  if (parts.length >= 3 && last) return last
  return img.createdAt.slice(0, 10)
}

/** Friendly label for a date key; non-date keys are shown verbatim. */
function labelFor(key: string): string {
  if (!DATE_KEY_RE.test(key)) return key
  const d = new Date(`${key}T00:00:00`)
  if (Number.isNaN(d.getTime())) return key
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

/**
 * Group an (already filtered) image list into date folders, newest-first. The
 * cover is the newest image in each folder. Operating on the filtered list
 * means preset/favorites/search naturally re-scope the folder counts and hide
 * empty dates.
 */
export function buildFolders(images: GalleryImage[]): GalleryFolder[] {
  const groups = new Map<string, { count: number; cover: GalleryImage }>()

  for (const img of images) {
    const key = dateKeyOf(img)
    const existing = groups.get(key)
    if (!existing) {
      groups.set(key, { count: 1, cover: img })
    } else {
      existing.count += 1
      if (img.createdAt > existing.cover.createdAt) existing.cover = img
    }
  }

  return Array.from(groups.entries())
    .map(([key, { count, cover }]) => ({
      key,
      label: labelFor(key),
      count,
      cover,
    }))
    .sort((a, b) => b.key.localeCompare(a.key))
}

/**
 * The folder each model saves into (output/<images or video>/<folder>/<day>/) and its name in the Gallery's model
 * filter. The scanner records that folder as `metadata.workflow` and the filter matches it exactly. A test checks
 * every save folder in the app is listed here, so a new model cannot go unfilterable again.
 */
export const PRESET_FOLDERS: Record<'image' | 'video', [folder: string, label: string][]> = {
  image: [
    ['Anima', 'Anima'], ['KREA2', 'Krea2'], ['QWEN21', 'Qwen-Image 2.1'], ['MOSS', 'MOSS'], ['KLEIN', 'FLUX 3 Klein'],
    ['H3IMAGE', 'MiniMax H3 Image'], ['ZIT', 'Z-Image Turbo'], ['SDXL', 'SDXL'], ['EDIT', 'Edit Image tools'],
    ['FilmStudio', 'Film Studio'],
  ],
  video: [['MinimaxH3', 'MiniMax H3'], ['LTX23', 'LTX 2.3'], ['FaceSwap', 'Face swap'], ['FilmStudio', 'Film Studio'], ['EditVideo', 'Edit Video tools'],
    ['VideoEditing', 'Video Editing']],
}

/**
 * The model filter's choices: every known folder (so the others stay pickable while one is filtered), then any other
 * folder the loaded items come from (a Video Helper film's, one of your own), under its folder name.
 */
export function presetChoices(media: 'image' | 'video', seen: (string | undefined)[]): [folder: string, label: string][] {
  const known = PRESET_FOLDERS[media]
  const extra = [...new Set(seen)].filter((w): w is string => !!w && !known.some(([f]) => f === w)).sort()
  return [...known, ...extra.map((w): [string, string] => [w, w])]
}
