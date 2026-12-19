import { goneRefModMessage, missingFiles, missingFilesMessage, nodeErrorsOf } from './missing-file'

interface NodeError {
  class_type?: string
  errors?: { type?: string; message?: string; details?: string; extra_info?: { input_name?: string; received_value?: unknown } }[]
}

interface SubmitResponse {
  prompt_id: string
  node_errors?: Record<string, NodeError>
}

/**
 * POST a prompt graph to ComfyUI (via the proxy) and return the prompt id.
 *
 * The proxy hands every `/prompt` to `postPrompt` (server-submit.ts), which
 * decides on the server whether ComfyUI must be flushed first (model switch,
 * or the last job was H3) — one decision shared with the film API, so a job
 * from either side sees the other's last job.
 *
 * ComfyUI answers 200 as long as ANY output node's chain validates — branches
 * that fail (e.g. a missing model file) are silently dropped from execution
 * and only reported in `node_errors`. Treat that as failure, and dequeue the
 * partial job so the surviving branches don't burn GPU time on a render the
 * user will never get.
 */
export async function submitPrompt(body: Record<string, unknown>): Promise<string> {
  const res = await fetch('/api/comfyui/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text()
    // Every other error keeps ComfyUI's own text — nothing is hidden.
    const missing = missingFiles(nodeErrorsOf(text))
    throw new Error(missing.length ? missingFilesMessage(missing) : goneRefModMessage(nodeErrorsOf(text)) ?? text)
  }
  const j = (await res.json()) as SubmitResponse
  const errs = Object.values(j.node_errors ?? {})
  if (errs.length > 0) {
    void fetch('/api/comfyui/queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delete: [j.prompt_id] }),
    }).catch(() => {})
    const missing = missingFiles(j.node_errors)
    if (missing.length) throw new Error(missingFilesMessage(missing))
    const gone = goneRefModMessage(j.node_errors)
    if (gone) throw new Error(gone)
    const summary = errs
      .slice(0, 3)
      .map((n) => {
        const e = n.errors?.[0]
        return [n.class_type, e?.message, e?.details].filter(Boolean).join(': ')
      })
      .join('; ')
    throw new Error(`ComfyUI rejected part of the graph (missing model?) — ${summary}`)
  }
  return j.prompt_id
}
