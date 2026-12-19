import { NextRequest, NextResponse } from 'next/server'
import { getSettings } from '@/lib/settings/settings'
import fs from 'fs'
import { probeEditSource } from '@/lib/video/probe-source'
import { clipPath } from '@/lib/video/clip-root'

/**
 * Probe a clip ComfyUI can serve — size, length, and whether it has sound —
 * for Edit Video, which needs them before it can build a graph. ffprobe reads
 * the file itself when the app knows ComfyUI's folders: that needs no running
 * ComfyUI, and a missing file is known to be missing (404 "gone"; every other
 * failure can be tried again). Without them it reads ComfyUI's own `/view` URL,
 * which works for input/ and output/ without the app knowing either folder.
 *
 * No entitlement check: it only describes a file, and the form calls it before
 * a key is even looked at.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { filename?: string; subfolder?: string; type?: string } | null
  const { filename, subfolder = '', type } = body ?? {}
  // Every path segment of both, either separator — a `..` anywhere is refused
  // before a command line is ever built.
  if (!filename || (type !== 'input' && type !== 'output') || `${subfolder}/${filename}`.split(/[\\/]/).some((p) => p === '..')) {
    return NextResponse.json({ error: 'Need { filename, subfolder?, type: input|output }' }, { status: 400 })
  }
  // The output folder is the app's own setting; the input folder is only a guess (beside it), wrong wherever the
  // output folder was moved (the wiki sandbox). So a gallery clip not on disk is gone, an upload not found is
  // simply asked of ComfyUI, which knows its own input folder.
  const guess = clipPath(type, subfolder, filename)
  const file = guess && fs.existsSync(guess) ? guess : null
  if (!file && guess && type === 'output') return NextResponse.json({ error: 'gone' }, { status: 404 })
  const url = file ?? `${getSettings().comfyuiBaseUrl.replace(/\/$/, '')}/view?${new URLSearchParams({ filename, subfolder, type })}`
  try {
    const p = await probeEditSource(url)
    if ('error' in p) return NextResponse.json(p, { status: 400 })
    return NextResponse.json(p)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
