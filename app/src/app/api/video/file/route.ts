import { NextRequest, NextResponse } from 'next/server'
import fs from 'fs'
import { clipPath, clipRoot } from '@/lib/video/clip-root'
import { serveVideoFile } from '@/lib/video/serve-file'

/**
 * A clip from ComfyUI's output or input folder, read from disk for playback:
 * Edit Video's player, its Before / After, History and versions. Addressed like
 * ComfyUI's own `/view` (`filename`, `subfolder`, `type`), but never through it:
 * see `serveVideoFile` for why two clips playing through `/view` stall ComfyUI.
 *
 * No entitlement check: it only plays files the app could already show.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const filename = sp.get('filename') ?? ''
  const type = sp.get('type')
  if (!filename || (type !== 'input' && type !== 'output')) {
    return NextResponse.json({ error: 'Need filename and type=input|output' }, { status: 400 })
  }
  const subfolder = sp.get('subfolder') ?? ''
  // An upload: the app only guesses ComfyUI's input folder (beside the output folder). Not found there, the clip
  // is played through ComfyUI, which knows where its input folder is.
  if (type === 'input') {
    const guess = clipPath('input', subfolder, filename)
    if (!guess || !fs.existsSync(guess)) {
      return NextResponse.redirect(new URL(`/api/comfyui/view?${new URLSearchParams({ filename, subfolder, type })}`, req.url), 307)
    }
  }
  const root = clipRoot(type)
  if (!root) return NextResponse.json({ error: 'ComfyUI folder not configured' }, { status: 500 })
  return serveVideoFile(root, subfolder, filename, req.headers.get('range'))
}
