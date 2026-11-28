export type HistoryEntry = {
  status?: { completed?: boolean; status_str?: string; messages?: [string, Record<string, unknown>][] }
  outputs?: Record<string, { images?: { filename: string; subfolder?: string; type?: string }[] }>
}

/** What /history says about one prompt; `queued` = ComfyUI's queue still holds it. Used by the helper route and the film API. */
export function renderStatus(entry: HistoryEntry | undefined, queued: boolean):
  { status: 'queued' | 'running' | 'done' | 'error' | 'unknown'; files: string[]; error?: string } {
  if (!entry) return { status: queued ? 'queued' : 'unknown', files: [] }
  if (entry.status?.status_str === 'error') {
    const msg = entry.status.messages?.find(([m]) => m === 'execution_error')?.[1]?.exception_message
    return { status: 'error', files: [], error: typeof msg === 'string' ? msg : 'ComfyUI reported an error' }
  }
  if (!entry.status?.completed) return { status: 'running', files: [] }
  // Core SaveVideo reports its mp4 under `images` (see output-media.ts); temp previews are not results.
  // ComfyUI on Windows writes the subfolder with backslashes ("video\MinimaxH3\2026-10-16").
  const files = Object.values(entry.outputs ?? {}).flatMap((o) => (o.images ?? [])
    .filter((f) => !f.type || f.type === 'output')
    .map((f) => [f.subfolder, f.filename].filter(Boolean).join('/').replace(/\\/g, '/')))
  return { status: 'done', files }
}
