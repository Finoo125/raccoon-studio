import { chatText, type ChatMessage } from '@/lib/director/ollama'
import { runBuiltinWriter } from '@/lib/prompt-builder/writer'
import { getSettings } from '@/lib/settings/settings'
import { currentLmsPort } from './lmstudio'
import { authHeaders, PROBE_PORTS, probeAddress, serverIdOf, type SavedServer } from './openai-server'
import { parseWriterId } from './writer-id'

export interface WriteDeps {
  builtin: (messages: ChatMessage[]) => Promise<string>
  ollama: (model: string, messages: ChatMessage[], opts: { think?: boolean; long?: boolean; signal?: AbortSignal }) => Promise<string>
  openai: (baseUrl: string, model: string, messages: ChatMessage[], extra: Record<string, unknown>, apiKey?: string, signal?: AbortSignal) => Promise<string>
  thinks: (model: string) => Promise<boolean>
  saved: () => SavedServer[]
  lmsPort: () => number
}

const lmsQueue = ((globalThis as unknown as { __raccoonLmsQueue?: { tail: Promise<unknown> } }).__raccoonLmsQueue ??=
  { tail: Promise.resolve() })

/** A server id → its address and key: one the user added, or one of the usual local ports. Never a URL from a request. */
export function findServer(id: string, saved: readonly SavedServer[]): { address: string; apiKey?: string } | null {
  const hit = saved.find((s) => s.id === id)
  if (hit) return hit
  const address = PROBE_PORTS.map((p) => probeAddress(p.port)).find((a) => serverIdOf(a) === id)
  return address ? { address } : null
}

export const serverAddress = (id: string, saved: readonly SavedServer[]) => findServer(id, saved)?.address ?? null

/** A long write (Film Studio's stories): 4096 tokens and 300 s instead of 800 and 90 s. */
export const LONG_TOKENS = 4096
const LONG_MS = 300_000

/** One answer from the writer an id names. Start a switched-off app first (ensureRunning) — once, not per version. */
export async function writeWith(id: string, messages: ChatMessage[], over: Partial<WriteDeps> = {},
  opts: { long?: boolean; signal?: AbortSignal } = {}): Promise<string> {
  const signal = opts.signal
  // The signal only when there is one: callers and tests see the same call as before Stop existed (LM Studio has no key).
  const openai = (base: string, model: string, extra: Record<string, unknown>, ...key: [string?]) => signal
    ? d.openai(base, model, messages, extra, key[0], signal)
    : d.openai(base, model, messages, extra, ...key)
  const d = { ...defaults(), ...over }
  const more = opts.long ? { max_tokens: LONG_TOKENS } : {}
  const ref = parseWriterId(id)
  if (!ref) throw new Error('Pick a writer first')
  switch (ref.kind) {
    case 'builtin':
      return d.builtin(messages)
    case 'ollama':
      // A thinking model thinks for seconds before every answer unless told not
      // to — 6–10 s against under 1 s per description (qwen3.5:4b, 2026-10-10).
      return d.ollama(ref.model, messages, { ...((await d.thinks(ref.model)) ? { think: false } : {}), ...(opts.long ? { long: true } : {}), ...(signal ? { signal } : {}) })
    case 'lmstudio': {
      // A model LM Studio loads just for us unloads 5 s after writing; one the user loaded stays.
      // One at a time: on a cold model the first request loads it and parallel ones 500 at once.
      // ponytail: one queue for all of LM Studio; per-model queues if anyone mixes models at once.
      const turn = lmsQueue.tail.then(() => openai(`http://127.0.0.1:${d.lmsPort()}`, ref.model, { ttl: 5, ...more }))
      lmsQueue.tail = turn.catch(() => undefined)
      return turn
    }
    case 'server': {
      const server = findServer(ref.server, d.saved())
      if (!server) throw new Error('That AI server isn’t in the list any more. Scan again.')
      // A thinking model (qwen3.5 in Unsloth Studio) otherwise spends the whole answer on
      // reasoning_content and leaves `content` empty. A server that refuses the switch gets a plain retry.
      const noThink = { chat_template_kwargs: { enable_thinking: false }, ...more }
      return openai(server.address, ref.model, noThink, server.apiKey).catch((err: unknown) => {
        if (!/^400: /.test(err instanceof Error ? err.message : '')) throw err
        return openai(server.address, ref.model, more, server.apiKey)
      })
    }
  }
}

/** An OpenAI-style chat call (LM Studio, llama.cpp, KoboldCpp, Jan, …). */
export async function chatOpenAI(baseUrl: string, model: string, messages: ChatMessage[], extra: Record<string, unknown> = {},
  fetcher: typeof fetch = fetch, timeoutMs = 90_000, apiKey?: string, signal?: AbortSignal): Promise<string> {
  const res = await fetcher(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders(apiKey) },
    body: JSON.stringify({ model, messages: messages.map(({ role, content }) => ({ role, content })),
      temperature: 0.8, max_tokens: 800, stream: false, ...extra }),
    signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) throw new Error(`${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`)
  const j = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  return (j.choices?.[0]?.message?.content ?? '').trim()
}

const thinking: Map<string, boolean> =
  ((globalThis as unknown as { __raccoonOllamaThinks?: Map<string, boolean> }).__raccoonOllamaThinks ??= new Map())

/** Whether an Ollama model has the thinking switch — asked once per model. */
async function ollamaThinks(model: string): Promise<boolean> {
  const known = thinking.get(model)
  if (known !== undefined) return known
  try {
    const r = await fetch(`${getSettings().ollamaBaseUrl}/api/show`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(3000),
    })
    const caps = r.ok ? ((await r.json()) as { capabilities?: string[] }).capabilities ?? [] : []
    thinking.set(model, caps.includes('thinking'))
    return caps.includes('thinking')
  } catch {
    return false
  }
}

function defaults(): WriteDeps {
  return {
    builtin: (m) => runBuiltinWriter(m),
    ollama: (model, m, { long, ...opts }) => chatText(model, m, long ? LONG_MS : undefined, { ...opts, ...(long ? { numPredict: LONG_TOKENS } : {}) }),
    openai: (base, model, m, extra, apiKey, signal) => chatOpenAI(base, model, m, extra, fetch, extra.max_tokens ? LONG_MS : 90_000, apiKey, signal),
    thinks: ollamaThinks,
    saved: () => getSettings().aiServers,
    lmsPort: currentLmsPort,
  }
}
