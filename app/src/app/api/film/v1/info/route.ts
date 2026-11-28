import { NextResponse } from 'next/server'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { getSettings } from '@/lib/settings/settings'
import { detectHardware } from '@/lib/hardware'
import { FILM_API_VERSION } from '@/lib/film/render-request'
import { readInstalled, COMFY_READ_TIMEOUT_MS } from '@/lib/film/installed'

export const runtime = 'nodejs'
// This machine's answer, asked fresh every time.
export const dynamic = 'force-dynamic'

/**
 * What Film Studio asks first: which Film API this Raccoon speaks (a 404 here
 * means one too old), whether ComfyUI is up and how busy (Film Studio hands
 * over one job at a time), the PC (Raccoon's own scan, no second one) and the
 * installed models in ComfyUI's own names.
 */
export async function GET() {
  const base = getComfyUIBase()
  const hardware = await detectHardware(getSettings().comfyuiBaseUrl, process.env.COMFYUI_MODELS_DIR ?? '')
  const queue = async () => {
    const res = await fetch(`${base}/queue`, { cache: 'no-store', signal: AbortSignal.timeout(COMFY_READ_TIMEOUT_MS) })
    if (!res.ok) throw new Error(`/queue answered ${res.status}`)
    return res.json()
  }
  try {
    const [q, models] = await Promise.all([queue(), readInstalled(base)])
    return NextResponse.json({
      api: FILM_API_VERSION, comfyui: 'up',
      queue: { running: q.queue_running?.length ?? 0, pending: q.queue_pending?.length ?? 0 },
      hardware, models,
    })
  } catch {
    return NextResponse.json({
      api: FILM_API_VERSION, comfyui: 'down', queue: { running: 0, pending: 0 }, hardware,
      models: { unet: [], checkpoint: [], lora: [], vae: [], textEncoder: [], upscale: [], swap: [] },
    })
  }
}
