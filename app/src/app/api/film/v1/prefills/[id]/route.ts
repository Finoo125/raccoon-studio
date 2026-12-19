import fs from 'fs'
import path from 'path'
import { NextResponse } from 'next/server'
import { getComfyUIBase, getComfyUIDir } from '@/lib/comfyui/server-state'
import { COMFY_READ_TIMEOUT_MS } from '@/lib/film/installed'
import { studioPrefill, takePrefill } from '@/lib/film/prefills'

export const dynamic = 'force-dynamic'

/** A FILM_PATH-checked input file (film/<name>) as base64: from this disk, else from ComfyUI itself; null when neither has it. */
async function readInput(file: string): Promise<string | null> {
  const comfy = getComfyUIDir()
  try { if (comfy) return fs.readFileSync(path.join(comfy, 'input', file)).toString('base64') } catch { /* not on this disk */ }
  try {
    const cut = file.lastIndexOf('/')
    const res = await fetch(`${getComfyUIBase()}/view?${new URLSearchParams({ filename: file.slice(cut + 1), subfolder: file.slice(0, cut), type: 'input' })}`,
      { cache: 'no-store', signal: AbortSignal.timeout(COMFY_READ_TIMEOUT_MS) })
    return res.ok ? Buffer.from(await res.arrayBuffer()).toString('base64') : null
  } catch {
    return null
  }
}

/** The Generate Video page in Film Studio's frame reads its prefill: `{ prefill: StudioPrefill }`, 404 once expired. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const p = /^[0-9a-f]{32}$/.test(id) ? takePrefill(id) : null
  if (!p) return NextResponse.json({ error: 'No such prefill' }, { status: 404 })
  // The start picture for the form's vision pass.
  const start = p.start ? await readInput(p.start.file) : null
  return NextResponse.json({ prefill: studioPrefill(p, () => start) })
}
