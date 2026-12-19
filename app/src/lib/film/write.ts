import type { ChatMessage } from '@/lib/director/ollama'
import { writerErrorMessage } from '@/lib/ai-writers/errors'
import { runTurn, type Phase } from '@/lib/ai-writers/gpu-turn'
import { scanWriters } from '@/lib/ai-writers/scan'
import { ensureRunning } from '@/lib/ai-writers/start'
import type { ScanResult } from '@/lib/ai-writers/types'
import { writerOptions } from '@/lib/ai-writers/view'
import { serverAddress, writeWith } from '@/lib/ai-writers/write'
import { parseWriterId, type WriterRef } from '@/lib/ai-writers/writer-id'
import { WRITER_RULES } from '@/lib/prompt-builder/enhance'
import { WriterTimeout } from '@/lib/prompt-builder/writer'
import { getSettings } from '@/lib/settings/settings'

/** Every write takes this much text in; `long` (a story, Film Studio writers 2026-12-07 §4.2) only asks for a long answer. */
export const MAX_SYSTEM = 8000
export const MAX_USER = 24000

/** The writers this PC has, as Raccoon's own writer list shows them (design 2026-12-03 §5.3). */
export async function filmWriters(scan: () => Promise<ScanResult> = () => scanWriters()) {
  return {
    writers: writerOptions(await scan()).map((o) => ({
      id: o.id, label: o.app === 'builtin' ? 'Built-in writer (basic)' : `${o.group}: ${o.name}`, off: o.off,
    })),
  }
}

interface WriteDeps {
  write: (id: string, messages: ChatMessage[], opts: { long?: boolean; signal?: AbortSignal }) => Promise<string>
  ensure: (ref: WriterRef) => Promise<void>
  /** The GPU turn around the write (gpu-turn.ts): a local writer waits for ComfyUI, frees it, writes, unloads. */
  turn: <T>(ref: WriterRef, write: (signal?: AbortSignal) => Promise<T>, o: { onPhase?: (p: Phase) => void; signal?: AbortSignal }) => Promise<T>
}

/**
 * One free write for Film Studio: `{ writer, system, user }` → `{ text }`. Raccoon's safety lines go after the
 * caller's system text, so they cannot depend on the caller. The answer keeps its shape (Film Studio reads JSON
 * from it); only think blocks go.
 */
export async function filmWrite(body: unknown, deps: Partial<WriteDeps> = {},
  o: { onPhase?: (p: Phase) => void; signal?: AbortSignal } = {}):
  Promise<{ text: string } | { error: string; status: 400 | 502 | 504 }> {
  const d: WriteDeps = { write: (id, m, opts) => writeWith(id, m, {}, opts), ensure: (r) => ensureRunning(r), turn: runTurn, ...deps }
  const b = (body ?? {}) as { writer?: unknown; system?: unknown; user?: unknown; long?: unknown }
  const long = b.long === true
  const maxSystem = MAX_SYSTEM
  const maxUser = MAX_USER
  const ref = typeof b.writer === 'string' ? parseWriterId(b.writer) : null
  if (!ref) return { error: 'Pick a writer first', status: 400 }
  const system = typeof b.system === 'string' ? b.system : b.system === undefined ? '' : null
  if (system === null || system.length > maxSystem) return { error: `system: text up to ${maxSystem} characters`, status: 400 }
  if (typeof b.user !== 'string' || !b.user.trim() || b.user.length > maxUser) {
    return { error: `user: 1 to ${maxUser} characters`, status: 400 }
  }
  const words = (err: unknown) => writerErrorMessage(err, ref,
    ref.kind === 'server' ? serverAddress(ref.server, getSettings().aiServers) ?? undefined : undefined)
  const messages: ChatMessage[] = [
    { role: 'system', content: [system.trim(), ...WRITER_RULES].filter(Boolean).join(' ') },
    { role: 'user', content: b.user },
  ]
  try {
    await d.ensure(ref)
    const text = (await d.turn(ref, (signal) => d.write(b.writer as string, messages, { ...(long ? { long } : {}), ...(signal ? { signal } : {}) }), o))
      .replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*$/, '').trim()
    return text ? { text } : { error: 'The writer returned nothing: try again', status: 502 }
  } catch (err) {
    if (err instanceof WriterTimeout) return { error: err.message, status: 504 }
    return { error: words(err), status: 502 }
  }
}
