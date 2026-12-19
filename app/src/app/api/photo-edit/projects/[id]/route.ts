import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/system/request-guard'
import { assertEntitled } from '@/lib/addons/guard'
import { deletePhotoProject, loadPhotoProject, savePhotoProject } from '@/lib/photo-edit/projects'
import type { EditState } from '@/lib/photo-edit/types'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Ctx) {
  const refused = guard(req)
  if (refused) return refused
  const denied = await assertEntitled('photo-editor')
  if (denied) return denied
  const project = loadPhotoProject((await params).id)
  return project ? NextResponse.json({ project }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}

/** The editor's autosave: `{ editState, name?, thumb? }`, thumb a `data:image/jpeg;base64,` URL of the result. */
export async function PUT(req: NextRequest, { params }: Ctx) {
  const refused = guard(req)
  if (refused) return refused
  const denied = await assertEntitled('photo-editor')
  if (denied) return denied
  const body = (await req.json().catch(() => null)) as { editState?: EditState; name?: string; thumb?: string } | null
  if (!body || (body.editState !== undefined && (typeof body.editState !== 'object' || body.editState === null))) {
    return NextResponse.json({ error: 'Bad edit' }, { status: 400 })
  }
  const thumb = body.thumb?.startsWith('data:image/jpeg;base64,') ? Buffer.from(body.thumb.slice(23), 'base64') : undefined
  const project = savePhotoProject((await params).id, { editState: body.editState, name: body.name, thumb })
  return project ? NextResponse.json({ project }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const refused = guard(req)
  if (refused) return refused
  const denied = await assertEntitled('photo-editor')
  if (denied) return denied
  try {
    deletePhotoProject((await params).id)
  } catch {
    return NextResponse.json({ error: 'Bad project id' }, { status: 400 }) // photoProjectDir refuses anything but [\w-]
  }
  return NextResponse.json({ ok: true })
}
