import { NextResponse, type NextRequest } from 'next/server'
import { familiesIn } from '@/lib/models/model-families'

/**
 * Every installed model in one folder → its base-model family (see
 * `familiesIn`). `?folder=` picks what to scan; it defaults to `loras`, which is
 * all this route did before the Model dropdown started filtering imported
 * checkpoints the same way.
 */
export async function GET(req: NextRequest) {
  return NextResponse.json({ families: familiesIn(req.nextUrl.searchParams.get('folder') ?? 'loras') })
}
