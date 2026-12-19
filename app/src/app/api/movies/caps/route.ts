import { NextResponse } from 'next/server'
import { assertEntitled } from '@/lib/addons/guard'
import { VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'
import { ffmpegCaps } from '@/lib/video-edit/ffmpeg-caps'

/** What this ffmpeg can do, for the editor to grey what it cannot (Stabilise without libvidstab). */
export async function GET() {
  const denied = await assertEntitled(VIDEO_EDITING_UNLOCK)
  if (denied) return denied
  const { vidstab, nvenc } = await ffmpegCaps()
  return NextResponse.json({ vidstab, nvenc })
}
