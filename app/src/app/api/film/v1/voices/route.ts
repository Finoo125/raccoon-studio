import { NextResponse } from 'next/server'
import { listVoices } from '@/lib/audio/voices-store'

export const dynamic = 'force-dynamic'

/**
 * Raccoon's saved voices for Film Studio (its voices round): newest first, without file paths. A voice's sample plays
 * from `voices/<id>/sample`; a video prefill names one as `voice`.
 */
export async function GET() {
  const voices = listVoices().map((v) => ({
    id: v.id, name: v.name, how: v.how, createdAt: v.createdAt,
    ...(v.description ? { description: v.description } : {}), ...(v.transcript ? { transcript: v.transcript } : {}),
  }))
  return NextResponse.json({ voices })
}
