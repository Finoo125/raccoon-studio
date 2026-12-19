import { NextRequest, NextResponse } from 'next/server'
import { deleteProject, isQuick, keepProject, loadProject, projectProblem, saveSentProject, touchQuick } from '@/lib/movies/projects'
import { assertEntitled } from '@/lib/addons/guard'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: NextRequest, { params }: Ctx) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  const loaded = loadProject(id)
  if (!loaded) {
    // On disk but not readable (a newer Raccoon's file): say why, not "not found" (long-film round).
    const why = projectProblem(id)
    return NextResponse.json({ error: why ?? 'Not found' }, { status: why ? 500 : 404 })
  }
  touchQuick(id) // opened again: not swept for another day
  return NextResponse.json({ ...loaded, quick: isQuick(id) })
}

/** `{ keep: true }`: a quick edit becomes a project of its own (listed, never swept). */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as { keep?: boolean }
  if (!loadProject(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (body.keep) keepProject(id)
  return NextResponse.json({ quick: isQuick(id) })
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as { project?: unknown; base?: unknown }
  const saved = saveSentProject(id, body.project, typeof body.base === 'string' ? body.base : undefined)
  if ('error' in saved) return NextResponse.json({ error: saved.error }, { status: saved.status })
  return NextResponse.json({ project: saved.project })
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  deleteProject(id)
  return NextResponse.json({ ok: true })
}
