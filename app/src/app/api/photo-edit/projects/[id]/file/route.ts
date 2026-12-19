import fs from 'fs'
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/system/request-guard'
import { assertEntitled } from '@/lib/addons/guard'
import { photoProjectFile } from '@/lib/photo-edit/projects'

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }

/** `?which=picture` (the copied original, default) or `?which=thumb` (the edited result, small). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const refused = guard(req)
  if (refused) return refused
  const denied = await assertEntitled('photo-editor')
  if (denied) return denied
  const which = req.nextUrl.searchParams.get('which') === 'thumb' ? 'thumb' : 'picture'
  const file = photoProjectFile((await params).id, which)
  if (!file) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const ext = file.split('.').pop()!.toLowerCase()
  return new NextResponse(new Uint8Array(fs.readFileSync(file)), {
    headers: { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'cache-control': 'no-store' },
  })
}
