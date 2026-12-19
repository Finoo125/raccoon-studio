import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import { guard } from '@/lib/system/request-guard'
import { assertEntitled } from '@/lib/addons/guard'
import { loadProject, projectDir } from '@/lib/movies/projects'
import { parseCube } from '@/lib/video-edit/cube'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'

/**
 * A project's imported LUTs (spec §4.1): POST stores an uploaded `.cube` under the project's `luts/` folder once it
 * parses, named `<name>-<8 hex of its content>.cube`: a grade's table key holds the file name, so a LUT edited and
 * uploaded again under the same name must be a new file, or the export would reuse the old table. GET hands one back
 * for the preview's bake. Excluded from the proxy (big files), so both guard themselves.
 */

type Ctx = { params: Promise<{ id: string }> }
const MAX_BYTES = 64 << 20
const lutsDir = (id: string) => path.join(projectDir(id), 'luts')

export async function POST(req: NextRequest, { params }: Ctx) {
  const refused = guard(req)
  if (refused) return refused
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  if (!loadProject(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const file = (await req.formData().catch(() => null))?.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: 'Missing file' }, { status: 400 })
  const name = path.basename(file.name).replace(/[^\w.\-() ]/g, '_')
  if (!/\.cube$/i.test(name)) return NextResponse.json({ error: 'Only .cube LUTs can be loaded' }, { status: 415 })
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'This LUT is too large' }, { status: 413 })
  const text = await file.text()
  let size: number
  try {
    size = parseCube(text).size
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'This is not a .cube LUT' }, { status: 400 })
  }
  const base = name.replace(/\.cube$/i, '')
  const stored = `${base}-${createHash('sha1').update(text).digest('hex').slice(0, 8)}.cube`
  fs.mkdirSync(lutsDir(id), { recursive: true })
  fs.writeFileSync(path.join(lutsDir(id), stored), text)
  return NextResponse.json({ file: stored, name: base, size })
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const refused = guard(req)
  if (refused) return refused
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { id } = await params
  const file = req.nextUrl.searchParams.get('file') ?? ''
  if (!/^[\w-]+$/.test(id) || path.basename(file) !== file || !/\.cube$/i.test(file)) return NextResponse.json({ error: 'Not a LUT of this project' }, { status: 400 })
  const p = path.join(lutsDir(id), file)
  if (!fs.existsSync(p)) return NextResponse.json({ error: 'The LUT is missing from this project' }, { status: 404 })
  return new NextResponse(fs.readFileSync(p, 'utf8'), { headers: { 'content-type': 'text/plain; charset=utf-8' } })
}
