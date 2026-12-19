import fs from 'fs'
import path from 'path'
import { NextResponse } from 'next/server'
import { getComfyUIDir } from '@/lib/comfyui/server-state'
import { getVoice } from '@/lib/audio/voices-store'
import { VOICE_ID } from '@/lib/film/prefills'

export const dynamic = 'force-dynamic'

/** A saved voice's sample (48 kHz mono WAV, what VoxCPM2 clones), for Film Studio to play and keep a copy of. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const voice = VOICE_ID.test(id) ? getVoice(id) : null
  const comfy = getComfyUIDir()
  if (!voice || !comfy) return NextResponse.json({ error: 'No such voice' }, { status: 404 })
  try {
    const bytes = fs.readFileSync(path.join(comfy, 'input', voice.sample))
    return new NextResponse(new Uint8Array(bytes), { headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'The voice’s sample is gone' }, { status: 404 })
  }
}
