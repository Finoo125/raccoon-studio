import { NextRequest, NextResponse } from 'next/server'
import { getSettings } from '@/lib/settings/settings'
import { probeEditSource } from '@/lib/video/probe-source'

/**
 * Probe a clip ComfyUI can serve — size, length, and whether it has sound —
 * for Edit mode, which needs all four before it can build a graph. ffprobe
 * reads ComfyUI's own `/view` URL, so this works the same for an upload in
 * input/ and a gallery clip in output/, without the app knowing either folder.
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
  const url = `${getSettings().comfyuiBaseUrl.replace(/\/$/, '')}/view?${new URLSearchParams({ filename, subfolder, type })}`
  try {
    const p = await probeEditSource(url)
    if ('error' in p) return NextResponse.json(p, { status: 400 })
    return NextResponse.json(p)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
