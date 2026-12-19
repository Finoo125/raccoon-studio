import AdmZip from 'adm-zip'
import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import type { MovieProject } from '@/types/movie'
import { assetsDir, isMovieMediaPath, projectDir, saveProject } from './projects'
import { migrateProject } from '@/lib/video-edit/migrate'

export const BUNDLE_FORMAT_VERSION = 1
export const BUNDLE_EXTENSION = '.rsmovie'

export interface BundleManifest {
  formatVersion: number
  exportedAt: string
  appName: string
}

export interface ParsedBundle {
  manifest: BundleManifest
  project: MovieProject
  /** Read one at a time when it is written (never all at once: a bundle may hold gigabytes of clips). */
  media: Map<string, { filename: string; data: () => Buffer }>
  /** The project's imported LUTs (`luts/<name>.cube`), by base name. */
  luts: Map<string, Buffer>
}

/** What a bundle may unpack to, all entries together (a zip of a few KB can claim terabytes). */
export const MAX_BUNDLE_UNPACKED = 16 * 2 ** 30

/** A LUT's stored name: a base name ending in .cube (anything else in a bundle is ignored). */
const isLutName = (name: string) => path.basename(name) === name && /^[\w.\-() ]+\.cube$/i.test(name)

/** Build a shareable .rsmovie zip: the project, its imported LUTs, and with media every non-offline asset file. */
export function buildBundle(project: MovieProject, includeMedia: boolean): Buffer {
  const zip = new AdmZip()
  const manifest: BundleManifest = {
    formatVersion: BUNDLE_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    appName: 'raccoon-studio',
  }
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)))
  zip.addFile('project.json', Buffer.from(JSON.stringify(project, null, 2)))
  // A grade's LUT is part of the project (small, and the export refuses without it), so it travels without media too.
  const luts = path.join(projectDir(project.id), 'luts')
  if (fs.existsSync(luts)) for (const f of fs.readdirSync(luts)) if (isLutName(f)) zip.addFile(`luts/${f}`, fs.readFileSync(path.join(luts, f)))
  if (includeMedia) {
    for (const asset of project.assets) {
      if (asset.offline || !isMovieMediaPath(asset.path)) continue
      let data: Buffer
      try {
        data = fs.readFileSync(asset.path)
      } catch {
        continue
      }
      zip.addFile(`assets/${asset.id}/${asset.filename}`, data)
    }
  }
  return zip.toBuffer()
}

/** Parse and validate a .rsmovie buffer. Throws with a user-facing message when invalid. */
export function parseBundle(buffer: Buffer): ParsedBundle {
  let zip: AdmZip
  try {
    zip = new AdmZip(buffer)
  } catch {
    throw new Error('Not a valid .rsmovie file (unreadable archive)')
  }
  // Checked before anything is unpacked. Each entry inflates to at most the size its header says (adm-zip's limit), so
  // the sum bounds it; a header claiming 0 bytes over a real payload is a lie.
  const entries = zip.getEntries()
  const claimed = (e: AdmZip.IZipEntry) => e.header.size || (e.header.compressedSize > 64 ? Infinity : 0)
  if (entries.reduce((n, e) => n + claimed(e), 0) > MAX_BUNDLE_UNPACKED) {
    throw new Error(`This .rsmovie file unpacks to more than ${MAX_BUNDLE_UNPACKED / 2 ** 30} GB, too big to import`)
  }
  const read = (name: string): Buffer => {
    const entry = zip.getEntry(name)
    if (!entry) throw new Error(`Not a valid .rsmovie file (missing ${name})`)
    return entry.getData()
  }
  let manifest: BundleManifest
  let project: MovieProject
  try {
    manifest = JSON.parse(read('manifest.json').toString()) as BundleManifest
    project = JSON.parse(read('project.json').toString()) as MovieProject
  } catch (err) {
    if (err instanceof Error && err.message.includes('.rsmovie')) throw err
    throw new Error('Not a valid .rsmovie file (corrupt metadata)')
  }
  if (typeof manifest.formatVersion !== 'number' || manifest.formatVersion > BUNDLE_FORMAT_VERSION) {
    throw new Error(
      `Unsupported bundle format version ${manifest.formatVersion} — update Raccoon Studio to import this file`,
    )
  }
  try {
    project = migrateProject(project).project
  } catch {
    throw new Error('Not a valid .rsmovie file (malformed project document)')
  }
  const media = new Map<string, { filename: string; data: () => Buffer }>()
  const luts = new Map<string, Buffer>()
  for (const entry of entries) {
    const m = /^assets\/([^/]+)\/(.+)$/.exec(entry.entryName)
    if (m && !entry.isDirectory) media.set(m[1], { filename: m[2], data: () => entry.getData() })
    const l = /^luts\/(.+)$/.exec(entry.entryName)
    if (l && !entry.isDirectory && isLutName(l[1])) luts.set(l[1], entry.getData())
  }
  return { manifest, project, media, luts }
}

/**
 * Import a bundle as a brand-new project: fresh project id, bundled media
 * extracted into the new project's assets dir (paths rewritten, source
 * becomes 'imported'); assets without bundled media keep their original
 * path and rely on offline-flagging at load.
 */
export function importBundle(buffer: Buffer): MovieProject {
  const { project, media, luts } = parseBundle(buffer)
  const id = randomUUID()
  const dir = assetsDir(id)
  fs.mkdirSync(dir, { recursive: true })
  if (luts.size) {
    const lutDir = path.join(projectDir(id), 'luts')
    fs.mkdirSync(lutDir, { recursive: true })
    for (const [name, data] of luts) fs.writeFileSync(path.join(lutDir, name), data)
  }

  const assets = project.assets.map((asset) => {
    const file = media.get(asset.id)
    // A non-bundled asset keeps its path only inside the studio's media folders —
    // the same project moved between your own machines — never a file elsewhere.
    if (!file) return isMovieMediaPath(asset.path) ? { ...asset, offline: undefined } : { ...asset, path: '', offline: true }
    const safeName = file.filename.replace(/[^\w.\-()\s]/g, '_')
    // Not the bundle's asset id: it is untrusted text, and on Windows a backslash in it climbs out of `dir`.
    const dest = path.join(dir, `${randomUUID()}-${safeName}`)
    fs.writeFileSync(dest, file.data())
    return { ...asset, path: dest, source: 'imported' as const, offline: undefined }
  })

  return saveProject({
    ...project,
    id,
    createdAt: new Date().toISOString(),
    assets,
  })
}
