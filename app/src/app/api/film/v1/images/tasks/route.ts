import { NextResponse } from 'next/server'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { getSettings } from '@/lib/settings/settings'
import { detectHardware } from '@/lib/hardware'
import { readInstalled } from '@/lib/film/installed'
import { familiesIn } from '@/lib/models/model-families'
import { pickEngine, advancedEngines, presetInstalled, fittingLoras, FILM_IMAGE_TASKS } from '@/lib/film/image-tasks'

export const runtime = 'nodejs'
// This machine's answer, asked fresh every time.
export const dynamic = 'force-dynamic'

/**
 * Every picture task with the engine this PC uses (Qwen 2.1 Edit from 16 GB,
 * else its fallback), what it lacks when it cannot run, and the installed
 * presets Advanced may pick. "New picture" is listed twice: with references it
 * runs on an edit model. `loras`: per engine, the installed LoRAs it can load.
 */
export async function GET() {
  const base = getComfyUIBase()
  const [hardware, installed] = await Promise.all([
    detectHardware(getSettings().comfyuiBaseUrl, process.env.COMFYUI_MODELS_DIR ?? ''),
    readInstalled(base).catch(() => null),
  ])
  if (!installed) return NextResponse.json({ error: 'ComfyUI is not reachable' }, { status: 502 })
  const rows = [...FILM_IMAGE_TASKS.map((task) => ({ task, references: false })), { task: 'new' as const, references: true }]
  const tasks = rows.map(({ task, references }) => ({
    task,
    ...(task === 'new' ? { references } : {}),
    ...pickEngine(task, { vramGb: hardware.vramGb, installed, hasReferences: references }),
    models: advancedEngines(task, references).filter((id) => presetInstalled(id, installed).length === 0),
  }))
  // Advanced → LoRAs: the installed files each engine named here can load.
  const families = familiesIn('loras')
  const engines = new Set(tasks.flatMap((t) => [...('engine' in t ? [t.engine] : []), ...t.models]))
  const loras = Object.fromEntries([...engines].map((id) => [id, fittingLoras(id, installed, families)]).filter(([, list]) => list.length))
  return NextResponse.json({ tasks, vramGb: hardware.vramGb, loras })
}
