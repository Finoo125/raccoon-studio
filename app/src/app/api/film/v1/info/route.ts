import { NextResponse } from 'next/server'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { getSettings } from '@/lib/settings/settings'
import { detectHardware } from '@/lib/hardware'
import { FILM_API_VERSION } from '@/lib/film/render-request'
import { readInstalled, COMFY_READ_TIMEOUT_MS } from '@/lib/film/installed'
import { videoEditingUnlocked } from '@/lib/film/cut-assets'
import { isFeatureUnlocked } from '@/lib/addons/entitlement'

export const runtime = 'nodejs'
// This machine's answer, asked fresh every time.
export const dynamic = 'force-dynamic'

/**
 * What Film Studio asks first: which Film API this Raccoon speaks (a 404 here
 * means one too old), whether ComfyUI is up and how busy (Film Studio hands
 * over one job at a time), the PC (Raccoon's own scan, no second one) and the
 * installed models in ComfyUI's own names, and how far Film Studio's embed mode goes (`embed`):
 * 2 = Generate / Edit Image / Gallery and Generate Video run inside Film Studio's frame (lib/embed.ts: `?embed=film`,
 * `?add=`, `?prefill=`, the panel's messages); 3 = also the story map polish calls `tagged`, `writers` and `write`;
 * 4 = also `cuts` and the Video Editing page's film layout (light editor); 5 = also long and streamed `write` and
 * `gpu-turns` (writers round). `videoEditing`: whether that add-on is unlocked.
 * `ends`: a video prefill takes `end` (the picture the video ends on) and cut shots take `soundIn` / `soundOut` (story-map joins).
 * `batch`: `prefills/<id>/renders` renders a prefill N times with the form's last film settings (`render-settings`).
 * `trims`: cut shots take `inSec` (a trim's in) and the cut takes `titles` (Film Studio's helper, cut round).
 * `voices`: `GET voices`, a voice's sample, a prefill's `voice`, and Generate Audio as an embed screen (voices round).
 * `edits`: `POST edits`, one edit over a run of clips, window by window (long-video edits round).
 * `refModOff`: a batch render takes `refMod: false` (Film Studio's AI mode).
 * `pov`: what POV films need: pictures take `grain: false`, a batch render takes `look`, `h3-prompts` take `pov`.
 * `faceSwaps`: `POST face-swaps`, the people's faces swapped onto a finished take.
 * `h3Prompts`: `POST h3-prompts`, `h3-prompts/messages` and `h3-prompts/finalize` (Raccoon's Prompt Helper writes a
 * prefill's H3 prompt); `promptHelper`: whether that add-on is unlocked (else those answer 403).
 */
export async function GET() {
  const base = getComfyUIBase()
  const hardware = await detectHardware(getSettings().comfyuiBaseUrl, process.env.COMFYUI_MODELS_DIR ?? '')
  const videoEditing = await videoEditingUnlocked().catch(() => false)
  const promptHelper = await isFeatureUnlocked('prompt-builder').catch(() => false)
  const queue = async () => {
    const res = await fetch(`${base}/queue`, { cache: 'no-store', signal: AbortSignal.timeout(COMFY_READ_TIMEOUT_MS) })
    if (!res.ok) throw new Error(`/queue answered ${res.status}`)
    return res.json()
  }
  try {
    const [q, models] = await Promise.all([queue(), readInstalled(base)])
    return NextResponse.json({
      api: FILM_API_VERSION, embed: 5, ends: true, batch: true, trims: true, voices: true, edits: true, h3Prompts: true, refModOff: true, middles: true, pov: true, faceSwaps: true, promptHelper, videoEditing, comfyui: 'up',
      queue: { running: q.queue_running?.length ?? 0, pending: q.queue_pending?.length ?? 0 },
      hardware, models,
    })
  } catch {
    return NextResponse.json({
      api: FILM_API_VERSION, embed: 5, ends: true, batch: true, trims: true, voices: true, edits: true, h3Prompts: true, refModOff: true, middles: true, pov: true, faceSwaps: true, promptHelper, videoEditing, comfyui: 'down', queue: { running: 0, pending: 0 }, hardware,
      models: { unet: [], checkpoint: [], lora: [], vae: [], textEncoder: [], upscale: [], swap: [] },
    })
  }
}
