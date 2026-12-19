import path from 'path'

/** Where exports land, under ComfyUI's output folder; the Gallery scans `video/` and lists this folder by name. */
export const EXPORT_FOLDER = 'video/VideoEditing/'

/** The day's folder, `YYYY-MM-DD`, in local time. */
export const dateKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * The file an export writes: `<root>/video/VideoEditing/<YYYY-MM-DD>/<name>.<ext>`, with the name reduced to letters,
 * digits and ` _.()-` (one `_` per other character, emoji included), cut to 120 characters, a Windows device name
 * (`CON`, `LPT3`…) given a `_`, and `(2)`, `(3)` … added when the name is taken.
 */
export function exportPath(outputRoot: string, projectName: string, ext: string, now: Date, exists: (p: string) => boolean): string {
  const dir = path.join(outputRoot, ...EXPORT_FOLDER.split('/').filter(Boolean), dateKey(now))
  const trimEnd = (s: string) => s.replace(/[. ]+$/, '')
  let base = trimEnd(trimEnd(projectName.trim().replace(/[^\w .()-]/gu, '_')).slice(0, 120)) || 'video'
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base += '_'
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${n === 1 ? base : `${base} (${n})`}.${ext}`)
    if (!exists(file)) return file
  }
}
