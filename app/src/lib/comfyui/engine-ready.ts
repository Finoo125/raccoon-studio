'use client'

import { useEffect, useState } from 'react'

/**
 * Has ComfyUI answered yet? The studio itself opens in about a second, ComfyUI needs a minute or more after a start or an
 * update. A page that asked for the model lists once at mount read the proxy's 502 as "nothing installed" and kept it
 * until a reload: the Models page called every file missing, and the video form switched saved LoRAs off for good
 * (2.2, 2026-12-20). So: read model lists only once this says true.
 */
const POLL_MS = 3000
const listeners = new Set<(answered: boolean) => void>()
let polling = false

async function answers(): Promise<boolean> {
  try {
    return (await fetch('/api/comfyui/system_stats', { cache: 'no-store', signal: AbortSignal.timeout(10_000) })).ok
  } catch {
    return false
  }
}

/** One poll for the whole page, while anybody waits. */
async function poll() {
  if (polling) return
  polling = true
  while (listeners.size) {
    const up = await answers()
    const now = [...listeners]
    if (up) listeners.clear()
    now.forEach((tell) => tell(up))
    if (up) break
    await new Promise((r) => setTimeout(r, POLL_MS))
  }
  polling = false
}

/** Calls `tell(false)` after every unanswered try and `tell(true)` once, then forgets it. Returns the stop. */
export function onEngineAnswer(tell: (answered: boolean) => void): () => void {
  listeners.add(tell)
  void poll()
  return () => { listeners.delete(tell) }
}

/** null = first try still out, false = not answering (asked again every few seconds), true = its lists can be read. */
export function useEngineReady(): boolean | null {
  const [ready, setReady] = useState<boolean | null>(null)
  useEffect(() => onEngineAnswer(setReady), [])
  return ready
}
