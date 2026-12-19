import fs from 'fs'
import path from 'path'
import { NextResponse } from 'next/server'
import { getComfyUIDir } from '@/lib/comfyui/server-state'
import { studioPrefill, takePrefill } from '@/lib/film/prefills'

export const dynamic = 'force-dynamic'

/** The Generate Video page in Film Studio's frame reads its prefill: `{ prefill: StudioPrefill }`, 404 once expired. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const p = /^[0-9a-f]{32}$/.test(id) ? takePrefill(id) : null
  if (!p) return NextResponse.json({ error: 'No such prefill' }, { status: 404 })
  // FILM_PATH-checked names (film/<name>): read from ComfyUI's input dir for the form's vision pass.
  const comfy = getComfyUIDir()
  const read = (file: string) => {
    try { return comfy ? fs.readFileSync(path.join(comfy, 'input', file)).toString('base64') : null } catch { return null }
  }
  return NextResponse.json({ prefill: studioPrefill(p, read) })
}
