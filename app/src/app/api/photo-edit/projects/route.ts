import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/system/request-guard'
import { assertEntitled } from '@/lib/addons/guard'
import { createPhotoProject, listPhotoProjects, type PhotoOrigin } from '@/lib/photo-edit/projects'

// Out of the proxy's matcher (a picture can pass its 10 MB cut), so every handler here calls guard() itself.

export async function GET(req: NextRequest) {
  const refused = guard(req)
  if (refused) return refused
  const denied = await assertEntitled('photo-editor')
  if (denied) return denied
  return NextResponse.json({ projects: listPhotoProjects() })
}

/** Multipart: `file` (the picture), `name`, `origin` (JSON: where it came from, shown as the file name). */
export async function POST(req: NextRequest) {
  const refused = guard(req)
  if (refused) return refused
  const denied = await assertEntitled('photo-editor')
  if (denied) return denied
  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: 'Missing picture' }, { status: 400 })
  let origin: PhotoOrigin
  try {
    const o = JSON.parse(String(form!.get('origin') ?? '')) as PhotoOrigin
    origin = o.kind === 'gallery'
      ? { kind: 'gallery', subfolder: String(o.subfolder ?? ''), filename: String(o.filename ?? '') }
      : { kind: 'upload', filename: String(o.filename ?? file.name) }
  } catch {
    origin = { kind: 'upload', filename: file.name }
  }
  const ext = (origin.filename.match(/\.([a-z0-9]+)$/i)?.[1] ?? file.type.split('/')[1] ?? '').replace('jpeg', 'jpg')
  try {
    const project = createPhotoProject(String(form!.get('name') ?? ''), origin, Buffer.from(await file.arrayBuffer()), ext)
    return NextResponse.json({ project }, { status: 201 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not make the project' }, { status: 415 })
  }
}
