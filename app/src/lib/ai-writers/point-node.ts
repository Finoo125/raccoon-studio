import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { getSettings } from '@/lib/settings/settings'
import { writerErrorMessage } from './errors'
import { currentLmsPort } from './lmstudio'
import { nodeBackend } from './node-backend'
import { ensureRunning } from './start'
import { findServer, serverAddress } from './write'
import type { WriterRef } from './writer-id'

/** Starts the picked writer's app if it is off, then points the video node at it: null, or what went wrong. */
export async function pointNodeAt(ref: WriterRef): Promise<{ error: string; status: 400 | 502 } | null> {
  const { ollamaBaseUrl, aiServers } = getSettings()
  const address = ref.kind === 'server' ? serverAddress(ref.server, aiServers) ?? undefined : undefined
  const backend = nodeBackend(ref, { ollamaBaseUrl, lmsPort: currentLmsPort(), server: (id) => findServer(id, aiServers) })
  if (!backend) {
    return {
      error: ref.kind === 'builtin'
        ? 'The built-in writer can’t write video scripts. Pick another writer.'
        : 'That AI server isn’t in the list any more. Scan again.',
      status: 400,
    }
  }
  try {
    await ensureRunning(ref)
  } catch (err) {
    return { error: writerErrorMessage(err, ref, address), status: 502 }
  }
  try {
    const res = await fetch(`${getComfyUIBase()}/rvn/set_backend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(backend),
    })
    if (!res.ok) return { error: `The video engine wouldn’t switch writers (HTTP ${res.status}).`, status: 502 }
  } catch {
    return { error: 'The video engine isn’t answering. Start it and try again.', status: 502 }
  }
  return null
}
