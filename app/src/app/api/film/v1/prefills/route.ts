import { NextResponse } from 'next/server'
import { checkPrefill, putPrefill } from '@/lib/film/prefills'
import { getVoice } from '@/lib/audio/voices-store'

export const dynamic = 'force-dynamic'

/** Film Studio's story map fills Raccoon's Generate Video form: a `FilmVideoPrefill` → `201 { id }` for `?prefill=<id>`. */
export async function POST(req: Request) {
  const prefill = checkPrefill(await req.json().catch(() => null))
  if ('error' in prefill) return NextResponse.json(prefill, { status: 400 })
  const voice = prefill.voice ? getVoice(prefill.voice) : null
  if (prefill.voice && !voice) return NextResponse.json({ error: 'That voice is not in Raccoon any more' }, { status: 400 })
  return NextResponse.json({ id: putPrefill(voice ? { ...prefill, voiceSample: voice.h3Sample } : prefill) }, { status: 201 })
}
