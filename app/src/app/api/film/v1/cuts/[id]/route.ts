import { NextResponse } from 'next/server'
import { checkCutRequest, updateCut } from '@/lib/film/cut'
import { cutAssets, videoEditingUnlocked } from '@/lib/film/cut-assets'
import { loadProject, saveProject } from '@/lib/movies/projects'
import type { MovieProject } from '@/types/movie'

export const dynamic = 'force-dynamic'

/** `offline` is load-time only; the stored project never carries it. */
const stored = (p: MovieProject): MovieProject => ({ ...p, assets: p.assets.map(({ offline: _o, ...a }) => a) }) // eslint-disable-line @typescript-eslint/no-unused-vars

/** What changed on the film path brought into its cut (spec §4.5): `200 { project: { id } }`. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await videoEditingUnlocked())) return NextResponse.json({ error: 'Video Editing is locked' }, { status: 403 })
  const { id } = await params
  const req = checkCutRequest(await request.json().catch(() => null))
  if (typeof req === 'string') return NextResponse.json({ error: req }, { status: 400 })
  const read = () => (/^[\w-]{1,64}$/.test(id) ? loadProject(id) : null)
  const first = read()
  if (!first) return NextResponse.json({ error: 'No such cut' }, { status: 404 })
  const assets = await cutAssets(req, stored(first.project).assets)
  if ('missing' in assets) return NextResponse.json({ error: 'Some takes are not in ComfyUI’s output folder', missing: assets.missing }, { status: 409 })
  // Probing took a while: the project as it is now (an open Raccoon tab may have saved meanwhile) is the one updated, in
  // one go. Nothing new to bring in: no save, so that tab stays in step.
  const now = read()
  if (!now) return NextResponse.json({ error: 'No such cut' }, { status: 404 })
  const before = stored(now.project)
  const after = updateCut(before, req, assets.assetOf)
  if (JSON.stringify(after) !== JSON.stringify(before)) saveProject(after, now.project.modifiedAt)
  return NextResponse.json({ project: { id } })
}
