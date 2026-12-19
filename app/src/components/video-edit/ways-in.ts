import type { MovieAsset } from '@/types/movie'
import { writeHandoff, type Handoff } from '@/lib/video-edit/handoff'
import { importFile } from './media'

/** What a way in needs of the router (Next's `useRouter()`). */
type Router = { push: (href: string) => void }

/** A new project named `name` holding these clips (and pictures), in order: made, handed over, opened. */
export async function openInVideoEditing(paths: string[], name: string, router: Router, opts: { quick?: boolean } = {}): Promise<void> {
  sendTo(await newProject(name, opts.quick), { add: paths, fresh: true }, router)
}

/** Quick edit from disk: a temporary project, the file uploaded into it, the editor opened on it. */
export async function quickEditFile(file: File, router: Router): Promise<void> {
  const id = await newProject(file.name.replace(/\.[^.]+$/, ''), true)
  let asset: MovieAsset
  try {
    asset = await importFile(id, file)
  } catch (e) {
    await fetch(`/api/movies/${id}`, { method: 'DELETE' }).catch(() => null)
    throw e
  }
  sendTo(id, { assets: [asset], fresh: true }, router)
}

async function newProject(name: string, quick = false): Promise<string> {
  const res = await fetch('/api/movies', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, quick }) })
  if (!res.ok) throw new Error('The project could not be made')
  return ((await res.json()) as { project: { id: string } }).project.id
}

/** These clips at the end of an existing project, which opens with them. */
export function addToProject(projectId: string, paths: string[], router: Router): void {
  sendTo(projectId, { add: paths }, router)
}

export function sendTo(projectId: string, h: Handoff, router: Router): void {
  writeHandoff(projectId, h)
  router.push(`/video-editing/${projectId}`)
}

/** One clip's file made into the project's asset (the import route probes it); throws a plain message. */
export async function importAsset(projectId: string, path: string): Promise<MovieAsset> {
  const res = await fetch(`/api/movies/${projectId}/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) })
  if (!res.ok) throw new Error(`${path.split(/[\\/]/).pop()} could not be added`)
  return ((await res.json()) as { asset: MovieAsset }).asset
}

/** A project name from the clips: the one clip's name, else how many. */
export const projectNameFor = (paths: string[]): string =>
  paths.length === 1 ? (paths[0].split(/[\\/]/).pop() ?? 'Clip').replace(/\.[^.]+$/, '') : `${paths.length} clips`

/** A Gallery item's file on disk (Video Editing's import takes it from ComfyUI's output folder). */
export const galleryPath = (item: { dir?: string; filename: string }): string => `${item.dir}${/[\\/]$/.test(item.dir ?? '') ? '' : '/'}${item.filename}`

