'use client'
import { useCallback, useEffect, useState } from 'react'
import { KREA2_TEXT_ENCODER } from '@/lib/video/describe'

/**
 * Describe one Edit picture with the user's describer: 'builtin' (a ComfyUI job, posted by the route straight to
 * ComfyUI so it never flushes H3) or 'ollama:<model>'.
 */
export function useDescribePicture() {
  const describe = useCallback(async (file: string, role: string | null, head: boolean, describeWith: string): Promise<string> => {
    const model = describeWith === 'builtin' ? 'builtin' : describeWith.startsWith('ollama:') ? describeWith.slice('ollama:'.length) : ''
    const res = await fetch('/api/video/describe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filename: file, role, head, model }) })
    const j = (await res.json()) as { text?: string; error?: string }
    if (!res.ok) throw new Error(j.error ?? res.statusText)
    return j.text ?? ''
  }, [])
  return { describe }
}

/** Which describers this PC has: the built-in one (Krea2's encoder listed by ComfyUI) and Ollama's vision models. */
export function useDescriberAvailability(): { builtinReady: boolean; visionModels: string[]; loaded: boolean } {
  const [state, setState] = useState({ builtinReady: false, visionModels: [] as string[], loaded: false })
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const read = () => void Promise.all([
      fetch('/api/comfyui/object_info/CLIPLoader').then((r) => r.json()).catch(() => null),
      fetch('/api/video/vision-models').then((r) => r.json()).catch(() => null),
    ]).then(([clip, vm]) => {
      if (!alive) return
      const now = describerAvailability(clip, vm)
      setState(now)
      // ComfyUI off or still starting: ask again until it answers (it read "no describer is installed" meanwhile).
      if (!now.loaded) timer = setTimeout(read, 5000)
    })
    read()
    return () => { alive = false; clearTimeout(timer) }
  }, [])
  return state
}

/** What ComfyUI's text-encoder list and Ollama's vision models say; `loaded` false while ComfyUI's list is unreadable. */
export function describerAvailability(clip: unknown, vm: unknown): { builtinReady: boolean; visionModels: string[]; loaded: boolean } {
  const names = (clip as { CLIPLoader?: { input?: { required?: { clip_name?: [string[]] } } } } | null)?.CLIPLoader?.input?.required?.clip_name?.[0]
  const models = (vm as { models?: unknown } | null)?.models
  const visionModels = Array.isArray(models) ? models.filter((m): m is string => typeof m === 'string') : []
  if (!Array.isArray(names)) return { builtinReady: false, visionModels, loaded: false }
  return { builtinReady: names.includes(KREA2_TEXT_ENCODER), visionModels, loaded: true }
}
