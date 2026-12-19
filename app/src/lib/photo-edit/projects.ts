import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import type { EditState } from './types'

/**
 * Photo projects (owner 2026-12-02): one picture plus its edit, reopened later with every slider, curve, crop and
 * mask still adjustable. The picture is copied in, so the project survives the original being moved or deleted.
 * `RACCOON_PHOTO_PROJECTS_DIR` moves them, like Video Editing's projects.
 */
export const PHOTO_PROJECTS_DIR = process.env.RACCOON_PHOTO_PROJECTS_DIR
  ? path.resolve(process.env.RACCOON_PHOTO_PROJECTS_DIR)
  : path.join(process.cwd(), 'projects', 'photos')

export type PhotoOrigin = { kind: 'gallery'; subfolder: string; filename: string } | { kind: 'upload'; filename: string }

export interface PhotoProject {
  id: string
  name: string
  createdAt: string
  modifiedAt: string
  /** The copied picture's file name inside the project folder (`picture.<ext>`). */
  picture: string
  origin: PhotoOrigin
  /** Null until the first save: the editor's defaults. */
  editState: EditState | null
}

export type PhotoProjectSummary = Pick<PhotoProject, 'id' | 'name' | 'createdAt' | 'modifiedAt'> & { hasThumb: boolean }

const PICTURE_EXT = /^(png|jpe?g|webp)$/i
export const THUMB = 'thumb.jpg'

export function photoProjectDir(id: string): string {
  // UUIDs only: deletePhotoProject rm -rf's this directory.
  if (!/^[\w-]+$/.test(id)) throw new Error(`Invalid project id: ${id}`)
  return path.join(PHOTO_PROJECTS_DIR, id)
}

const projectFile = (id: string) => path.join(photoProjectDir(id), 'project.json')

/** Never written in place (the file holds every brush stroke): `.tmp`, the previous copy kept as `.bak`, then a rename. */
function writeProject(p: PhotoProject) {
  const file = projectFile(p.id)
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(p, null, 2))
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`)
  fs.renameSync(`${file}.tmp`, file)
}

export function listPhotoProjects(): PhotoProjectSummary[] {
  let dirs: string[]
  try { dirs = fs.readdirSync(PHOTO_PROJECTS_DIR) } catch { return [] }
  const out: PhotoProjectSummary[] = []
  for (const dir of dirs) {
    const p = loadPhotoProject(dir)
    if (p) out.push({ id: p.id, name: p.name, createdAt: p.createdAt, modifiedAt: p.modifiedAt, hasThumb: fs.existsSync(path.join(photoProjectDir(dir), THUMB)) })
  }
  return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
}

export function createPhotoProject(name: string, origin: PhotoOrigin, bytes: Buffer, ext: string): PhotoProject {
  const e = ext.replace(/^\./, '').toLowerCase()
  if (!PICTURE_EXT.test(e)) throw new Error('Not a PNG, JPEG or WebP picture')
  const id = randomUUID()
  const now = new Date().toISOString()
  const project: PhotoProject = {
    id, name: name.trim() || origin.filename.replace(/\.[^.]+$/, '') || 'Untitled photo',
    createdAt: now, modifiedAt: now, picture: `picture.${e}`, origin, editState: null,
  }
  fs.mkdirSync(photoProjectDir(id), { recursive: true })
  fs.writeFileSync(path.join(photoProjectDir(id), project.picture), bytes)
  writeProject(project)
  return project
}

/** The project, or its `.bak` when `project.json` is missing or broken (a write cut short); null when neither reads. */
export function loadPhotoProject(id: string): PhotoProject | null {
  for (const file of [projectFile, (i: string) => `${projectFile(i)}.bak`]) {
    try { return JSON.parse(fs.readFileSync(file(id), 'utf8')) as PhotoProject } catch { /* next */ }
  }
  return null
}

/** The editor's autosave: the edit (and a small picture of the result for the list). */
export function savePhotoProject(id: string, patch: { editState?: EditState; name?: string; thumb?: Buffer }): PhotoProject | null {
  const p = loadPhotoProject(id)
  if (!p) return null
  const saved: PhotoProject = {
    ...p,
    ...(patch.editState ? { editState: patch.editState } : {}),
    ...(patch.name?.trim() ? { name: patch.name.trim() } : {}),
    modifiedAt: new Date().toISOString(),
  }
  writeProject(saved)
  if (patch.thumb) fs.writeFileSync(path.join(photoProjectDir(id), THUMB), patch.thumb)
  return saved
}

/** The project's picture, or its result thumbnail; null when missing. */
export function photoProjectFile(id: string, which: 'picture' | 'thumb'): string | null {
  const p = loadPhotoProject(id)
  if (!p) return null
  const file = path.join(photoProjectDir(id), which === 'thumb' ? THUMB : p.picture)
  return fs.existsSync(file) ? file : null
}

export function deletePhotoProject(id: string): void {
  fs.rmSync(photoProjectDir(id), { recursive: true, force: true })
}
