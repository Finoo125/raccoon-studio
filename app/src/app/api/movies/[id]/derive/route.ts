import { NextRequest, NextResponse } from 'next/server'
import { assertEntitled } from '@/lib/addons/guard'
import { deriveStatus, ensureDerived, type DeriveStatus } from '@/lib/video-edit/derive'
import { specKey, type DeriveSpec } from '@/lib/video-edit/derive-spec'
import { validDeriveSpec } from '@/lib/video-edit/derive-valid'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'

// A 10-minute film of 150 clips can need 4 made files each; they run 4 at a time (`ensureDerived`), so the ask is cheap.
const MAX_SPECS = 2000

/**
 * The editor's made files (spec §4.6): answers each spec's state at once and starts the ones that are missing. The
 * editor asks again while any is running.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  await params
  const body = (await req.json().catch(() => null)) as { specs?: unknown } | null
  const specs = body?.specs
  if (!Array.isArray(specs) || specs.length > MAX_SPECS || !specs.every((x) => validDeriveSpec(x))) {
    return NextResponse.json({ error: 'Send { specs }: made-file specs whose files are in a project or the output folder' }, { status: 400 })
  }
  const status: Record<string, DeriveStatus> = {}
  for (const spec of specs as DeriveSpec[]) {
    let st = deriveStatus(spec)
    if (st.state === 'missing') {
      void ensureDerived(spec).catch(() => {}) // its failure is kept for deriveStatus
      st = { state: 'running' }
    }
    status[specKey(spec)] = st
  }
  return NextResponse.json({ status })
}
