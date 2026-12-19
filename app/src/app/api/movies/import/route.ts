import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/system/request-guard'
import { importBundle } from '@/lib/movies/bundle'
import { assertEntitled } from '@/lib/addons/guard'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'

const MAX_UPLOAD = 4 * 2 ** 30
const tooBig = () => NextResponse.json({ error: 'This .rsmovie file is too big to import (over 4 GB). Share it without media instead.' }, { status: 413 })

export async function POST(req: NextRequest) {
  const refused = guard(req)
  if (refused) return refused
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  // The upload is held in memory (adm-zip reads a whole archive): refused before it is read when it says it is too big.
  if (Number(req.headers.get('content-length')) > MAX_UPLOAD) return tooBig()
  const fd = await req.formData().catch(() => null)
  const file = fd?.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: 'Missing file' }, { status: 400 })
  if (file.size > MAX_UPLOAD) return tooBig()
  try {
    const project = importBundle(Buffer.from(await file.arrayBuffer()))
    return NextResponse.json({ project }, { status: 201 })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Import failed' },
      { status: 400 },
    )
  }
}
