import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { PROJECT_VERSION, SHAPE_SIZES, type MovieProject, type MovieProjectSummary } from '@/types/movie'
import { migrateProject } from '@/lib/video-edit/migrate'

/** Video Editing's projects; `RACCOON_MOVIE_PROJECTS_DIR` moves them (the wiki sandbox keeps its own). */
export const PROJECTS_DIR = process.env.RACCOON_MOVIE_PROJECTS_DIR ? path.resolve(process.env.RACCOON_MOVIE_PROJECTS_DIR) : path.join(process.cwd(), 'projects', 'movies')

export function projectDir(id: string): string {
  // IDs are UUIDs. Anything path-like (`..`, separators, drive letters) must
  // never reach the join below — deleteProject rm -rf's this directory.
  if (!/^[\w-]+$/.test(id)) throw new Error(`Invalid project id: ${id}`)
  return path.join(PROJECTS_DIR, id)
}

export function assetsDir(id: string): string {
  return path.join(projectDir(id), 'assets')
}

/**
 * Movie media lives in the projects folder or ComfyUI's output — the only places
 * the editor serves from (api/movies/media). A path from a project document is
 * data from a file someone may have shared, so nothing reads a file outside them.
 */
export function isMovieMediaPath(p: string): boolean {
  if (!p) return false
  return [PROJECTS_DIR, process.env.COMFYUI_OUTPUT_DIR].some((root) => !!root && insideFolder(p, root))
}

/** `file` lies inside `root`; on Windows letter case does not count (`C:\AI` and `c:\ai` are one folder). */
export function insideFolder(file: string, root: string): boolean {
  const fold = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s)
  return fold(path.resolve(file)).startsWith(fold(path.resolve(root) + path.sep))
}

const projectFile = (id: string) => path.join(projectDir(id), 'project.json')

/** The project's JSON: `project.json`, else the copy the last save kept (a write cut short, a crash). Throws if neither parses. */
export function readProjectFile(id: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(projectFile(id), 'utf8'))
  } catch (err) {
    try {
      return JSON.parse(fs.readFileSync(`${projectFile(id)}.bak`, 'utf8'))
    } catch {
      throw err
    }
  }
}

export function listProjects(): MovieProjectSummary[] {
  let dirs: string[]
  try {
    dirs = fs.readdirSync(PROJECTS_DIR)
  } catch {
    return []
  }
  const out: MovieProjectSummary[] = []
  for (const dir of dirs) {
    try {
      if (isQuick(dir)) continue // a quick edit is no project until it is kept
      const p = readProjectFile(dir) as MovieProject
      out.push({ id: p.id, name: p.name, createdAt: p.createdAt, modifiedAt: p.modifiedAt })
    } catch { /* skip broken dirs */ }
  }
  return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
}

export function createProject(name: string): MovieProject {
  const id = randomUUID()
  const now = new Date().toISOString()
  const project: MovieProject = {
    id,
    name: name.trim() || 'Untitled movie',
    createdAt: now,
    modifiedAt: now,
    version: PROJECT_VERSION,
    settings: { ...SHAPE_SIZES['16:9'], fps: 24, shape: '16:9' },
    assets: [],
    tracks: [
      { id: randomUUID(), kind: 'video', clips: [] },
      { id: randomUUID(), kind: 'audio', role: 'clip-sound', clips: [] },
    ],
  }
  fs.mkdirSync(assetsDir(id), { recursive: true })
  return saveProject(project) // its modifiedAt is the file's (a tab's first save names it)
}

/**
 * Loads a project, brought to the current document version, and flags assets whose files vanished as offline.
 * `notices` are one-time messages from the migration (an old project whose clips had to move).
 */
export function loadProject(id: string): { project: MovieProject; notices: string[] } | null {
  try {
    const raw = readProjectFile(id) as { version?: unknown } | null
    const migrated = migrateProject(raw)
    let project = migrated.project
    const notices = migrated.notices
    // A Movie Maker (v1) file is migrated once: the v2 project is saved, so its notice is shown once, and the v1 file
    // is kept beside it. The saved one is returned: its `modifiedAt` is the editor's first base (final review #1).
    if (raw?.version !== PROJECT_VERSION) {
      // What was read: `project.json` may be gone and its `.bak` read instead.
      const backup = path.join(projectDir(id), 'project.v1.json')
      if (!fs.existsSync(backup)) fs.writeFileSync(backup, JSON.stringify(raw, null, 2))
      project = saveProject(project)
    }
    return { project: withOffline(project), notices }
  } catch {
    return null
  }
}

/** Why a project that is on disk can not be opened (a newer Raccoon's file, broken JSON); null when there is no such project. */
export function projectProblem(id: string): string | null {
  if (!fs.existsSync(projectFile(id)) && !fs.existsSync(`${projectFile(id)}.bak`)) return null
  try {
    migrateProject(readProjectFile(id))
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

/** `after`: the stored file's `modifiedAt`; the new one is later even within the same millisecond (a tab's base must differ). */
export function saveProject(project: MovieProject, after?: string): MovieProject {
  const prev = after ? Date.parse(after) : NaN
  const saved = { ...project, modifiedAt: new Date(Number.isFinite(prev) ? Math.max(Date.now(), prev + 1) : Date.now()).toISOString() }
  fs.mkdirSync(projectDir(project.id), { recursive: true })
  // Never written in place: a write cut short would leave no project. The previous copy stays as `.bak`.
  const file = projectFile(project.id)
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(saved, null, 2))
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`)
  fs.renameSync(`${file}.tmp`, file)
  return saved
}

/**
 * Save the project a browser sent for project `id` (the editor's autosave, or an export of what it shows). `base` is
 * the `modifiedAt` that browser last saw: a save from a tab that missed another tab's save is refused (409). No base
 * (an older page) or no stored `modifiedAt` (an old file) skips the check.
 */
export function saveSentProject(id: string, raw: unknown, base?: string): { project: MovieProject } | { error: string; status: number } {
  const stored = loadProject(id)
  if (!stored) return { error: 'Not found', status: 404 }
  const storedAt = stored.project.modifiedAt
  if (base && storedAt && base !== storedAt) return { error: 'This project was changed in another tab or window', status: 409 }
  const sent = checkSent(id, raw)
  return 'error' in sent ? sent : { project: saveProject(sent.project, storedAt) }
}

/**
 * The project the editor posted with a request that only reads it (Check this frame, Match colours, Edit with AI),
 * checked but not saved: saving here would move the file's `modifiedAt` past the editor's base, and its next autosave
 * would be refused as a change from another tab (final review #2). Offline files are marked as `loadProject` does.
 */
export function sentProject(id: string, raw: unknown): { project: MovieProject } | { error: string; status: number } {
  if (!loadProject(id)) return { error: 'Not found', status: 404 }
  const sent = checkSent(id, raw)
  if ('error' in sent) return sent
  return { project: withOffline(sent.project) }
}

/**
 * Assets marked offline when their file is gone, or lies outside the studio's media folders: a path from a document is
 * data from a file someone may have shared, and an offline asset never reaches ffmpeg (the plan, the made files, Match
 * colours). The path itself is kept, so a media folder that comes back brings the clip back.
 */
function withOffline(project: MovieProject): MovieProject {
  return { ...project, assets: project.assets.map((a) => ({ ...a, offline: !isMovieMediaPath(a.path) || !fs.existsSync(a.path) })) }
}

function checkSent(id: string, raw: unknown): { project: MovieProject } | { error: string; status: number } {
  let project: MovieProject
  try {
    project = migrateProject(raw).project
  } catch {
    return { error: 'Not a movie project', status: 400 }
  }
  if (project.id !== id) return { error: 'Project id mismatch', status: 400 }
  return { project }
}

export function deleteProject(id: string): void {
  fs.rmSync(projectDir(id), { recursive: true, force: true })
}

/**
 * Quick edit (owner 2026-12-02): one video opened straight into the editor, temporary unless kept. It is an ordinary
 * project (the editor, autosave and export all need one) marked by a `quick` file: hidden from the list, removed a day
 * after its last save the next time a quick edit starts, and made a real project by `keepProject`.
 * ponytail: swept on the next quick edit only — an unused install keeps its last few quick edits on disk until then.
 */
const quickMarker = (id: string) => path.join(projectDir(id), 'quick')
export const QUICK_TTL_MS = 24 * 60 * 60 * 1000

export function isQuick(id: string): boolean {
  try { return fs.existsSync(quickMarker(id)) } catch { return false }
}

export function createQuickProject(name: string, now = Date.now()): MovieProject {
  sweepQuickProjects(now)
  const project = createProject(name)
  fs.writeFileSync(quickMarker(project.id), '')
  return project
}

/** An opened quick edit counts as used (the sweep reads its file's time); a save refreshes it too. */
export function touchQuick(id: string): void {
  try { if (isQuick(id)) fs.utimesSync(projectFile(id), new Date(), new Date()) } catch { /* gone meanwhile */ }
}

export function keepProject(id: string): void {
  fs.rmSync(quickMarker(id), { force: true })
}

/** Quick edits not saved for a day go: by then no tab is editing or exporting them. */
export function sweepQuickProjects(now = Date.now()): void {
  let dirs: string[]
  try { dirs = fs.readdirSync(PROJECTS_DIR) } catch { return }
  for (const dir of dirs) {
    try {
      if (isQuick(dir) && now - fs.statSync(projectFile(dir)).mtimeMs > QUICK_TTL_MS) deleteProject(dir)
    } catch { /* not a project folder */ }
  }
}
