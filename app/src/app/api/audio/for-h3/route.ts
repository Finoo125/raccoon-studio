import { NextRequest, NextResponse } from 'next/server'
import { makeH3Line, outputSource } from '@/lib/audio/voice-files'

/**
 * Exact line → H3: a kept take (`{ file }`, output-relative) as H3 reads audio, stereo 32 kHz, in
 * `input/voices/lines/` → `{ input, seconds }`.
 */
export async function POST(req: NextRequest) {
  const file = ((await req.json().catch(() => null)) as { file?: unknown } | null)?.file
  const source = typeof file === 'string' ? outputSource(file) : null
  if (!source) return NextResponse.json({ error: 'Name the take to send (an output file)' }, { status: 400 })
  try {
    return NextResponse.json(await makeH3Line(source, file as string))
  } catch (e) {
    return NextResponse.json({ error: `Could not convert the take: ${(e as Error).message}` }, { status: 502 })
  }
}
