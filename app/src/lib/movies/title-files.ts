import fs from 'fs'
import os from 'os'
import path from 'path'
import { randomUUID } from 'crypto'
import type { TitleImage } from '@/lib/video-edit/export-request'
import type { ExportOptions } from '@/lib/video-edit/ffmpeg-args'

/**
 * The titles a browser drew (spec §4.3), written as PNG files for ffmpeg into a folder of their own; `remove` deletes
 * them once ffmpeg is done. Ids were checked (`parseTitleImages`), so they are safe file names.
 */
export function writeTitleFiles(images: TitleImage[] | undefined): { titles: NonNullable<ExportOptions['titles']>; remove: () => void } {
  if (!images?.length) return { titles: {}, remove: () => {} }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `raccoon-titles-${randomUUID().slice(0, 8)}-`))
  const titles: NonNullable<ExportOptions['titles']> = {}
  for (const t of images) {
    const file = path.join(dir, `${t.clipId}.png`)
    fs.writeFileSync(file, Buffer.from(t.png, 'base64'))
    titles[t.clipId] = { path: file, x: t.x, y: t.y }
  }
  return { titles, remove: () => fs.rmSync(dir, { recursive: true, force: true }) }
}
