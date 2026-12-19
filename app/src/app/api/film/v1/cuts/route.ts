import { NextResponse } from 'next/server'
import { checkCutRequest, makeCut } from '@/lib/film/cut'
import { cutAssets, videoEditingUnlocked } from '@/lib/film/cut-assets'
import { createProject, deleteProject, saveProject } from '@/lib/movies/projects'

export const dynamic = 'force-dynamic'

/** Film Studio's rough cut (light editor spec §4.5): a film path → a new Video Editing project, `201 { project: { id } }`. */
export async function POST(request: Request) {
  if (!(await videoEditingUnlocked())) return NextResponse.json({ error: 'Video Editing is locked' }, { status: 403 })
  const req = checkCutRequest(await request.json().catch(() => null))
  if (typeof req === 'string') return NextResponse.json({ error: req }, { status: 400 })
  const assets = await cutAssets(req)
  if ('missing' in assets) return NextResponse.json({ error: 'Some takes are not in ComfyUI’s output folder', missing: assets.missing }, { status: 409 })
  const project = createProject(req.name)
  try {
    saveProject(makeCut(project, req, assets.assetOf), project.modifiedAt)
  } catch (err) {
    deleteProject(project.id)
    throw err
  }
  return NextResponse.json({ project: { id: project.id } }, { status: 201 })
}
