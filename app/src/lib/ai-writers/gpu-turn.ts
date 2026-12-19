/**
 * GPU turns (Film Studio writers design 2026-12-07 §4.1): a writer on this PC and ComfyUI never hold the GPU at the
 * same time. A Film API write with a local writer waits for ComfyUI's queue to empty, frees ComfyUI's VRAM, writes,
 * then unloads the writer. Every ComfyUI submit goes through `guarded` first: it waits for a running turn, unloads
 * Ollama and LM Studio, and only WARNS (the Logs) about a local writer server (KoboldCpp, llama.cpp, …) that can't be
 * unloaded: refusing every render for it stopped people who keep one open for the Prompt Helper (owner, 2026-12-18).
 * Both share one lock, so a render that arrives mid-write starts after the writer unloads, never during.
 */
import os from 'node:os'
import { getComfyUIBase } from '@/lib/comfyui/server-state'
import { forgetLoaded } from '@/lib/comfyui/server-submit'
import { runFile } from '@/lib/hardware'
import { log } from '@/lib/logging/logger'
import { getSettings, type AppSettings } from '@/lib/settings/settings'
import { currentLmsPort, lmsCliPath, probeLms } from './lmstudio'
import { isLocalUrl } from './ollama-local'
import { listServerModels, PROBE_PORTS, probeAddress } from './openai-server'
import type { WriterRef } from './writer-id'

export type Phase = { phase: 'waiting'; renders: number } | { phase: 'freeing' | 'loading' | 'writing' | 'unloading' }

type WriterSettings = Pick<AppSettings, 'ollamaBaseUrl' | 'aiServers'>

export interface TurnDeps {
  on(): boolean
  settings(): WriterSettings
  /** Jobs running or waiting in ComfyUI. */
  queue(): Promise<number>
  free(): Promise<void>
  unload(ref: WriterRef): Promise<void>
  /** Unloads whatever Ollama and LM Studio still hold. */
  unloadAll(): Promise<void>
  /** Local writer servers that answer with a model list: nothing can unload them. */
  localServers(): Promise<{ kind: string; address: string }[]>
  /** A local server still holds VRAM: the render goes anyway, this says so. */
  warn(message: string): void
  sleep(ms: number): Promise<void>
}

const POLL_MS = 2000
/** After Stop, how long the turn waits for the writer's own call to end before it lets renders go anyway. */
const STOP_GRACE_MS = 30_000
const PROBE_MS = 500
const lock = ((globalThis as unknown as { __raccoonGpuTurn?: { tail: Promise<unknown> } }).__raccoonGpuTurn ??=
  { tail: Promise.resolve() })

/** Runs `fn` alone on the GPU: after every earlier turn or guarded submit, before any later one. */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = lock.tail.then(fn)
  lock.tail = run.catch(() => undefined) // a failed turn must not stall the next
  return run
}

/** A writer that runs on this PC: LM Studio, Ollama at a local address, or an AI server at a local address. */
export function isLocalWriter(ref: WriterRef, s: WriterSettings): boolean {
  switch (ref.kind) {
    case 'lmstudio': return true
    case 'ollama': return isLocalUrl(s.ollamaBaseUrl)
    case 'server': {
      const saved = s.aiServers.find((x) => x.id === ref.server)
      // A probed server (no saved entry) is always on 127.0.0.1.
      return saved ? isLocalUrl(saved.address) : true
    }
    default: return false
  }
}

const aborted = () => new DOMException('The write was aborted', 'AbortError')

/** `p`, or a rejection as soon as `signal` aborts. */
function untilAbort<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p
  if (signal.aborted) return Promise.reject(aborted())
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(aborted())
    signal.addEventListener('abort', stop, { once: true })
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

/**
 * One write in a GPU turn (§4.1). A remote writer, the built-in writer or GPU turns off: just the write. `write` gets
 * the abort signal, so Stop closes the writer's own call; the turn still holds the GPU until that call has ended (a
 * writer still generating holds its VRAM), at most STOP_GRACE_MS.
 */
export function runTurn<T>(ref: WriterRef, write: (signal?: AbortSignal) => Promise<T>,
  o: { onPhase?: (p: Phase) => void; signal?: AbortSignal } = {}, over: Partial<TurnDeps> = {}): Promise<T> {
  const d = { ...defaults(), ...over }
  if (!d.on() || !isLocalWriter(ref, d.settings())) return write(o.signal)
  const say = (p: Phase) => o.onPhase?.(p)
  const AGAIN = Symbol('again')
  /** The turn itself, inside the lock; AGAIN when a render reached ComfyUI between the wait and the lock. */
  const inLock = async (): Promise<T | typeof AGAIN> => {
    if (o.signal?.aborted) throw aborted()
    if (await d.queue()) return AGAIN
    say({ phase: 'freeing' })
    await d.free()
    let running: Promise<T> | null = null
    try {
      // The writer apps load on demand, inside the one write call: "loading" is shown until it is sent.
      say({ phase: 'loading' })
      say({ phase: 'writing' })
      if (o.signal?.aborted) throw aborted()
      running = write(o.signal)
      return await untilAbort(running, o.signal)
    } finally {
      if (running) await Promise.race([running.then(() => undefined, () => undefined), d.sleep(STOP_GRACE_MS)])
      say({ phase: 'unloading' })
      await d.unload(ref).catch(() => undefined)
    }
  }
  return (async () => {
    for (;;) {
      // Wait for ComfyUI outside the lock: a render that arrives meanwhile goes to ComfyUI at once instead of
      // hanging behind a writer that has not started. ponytail: renders keep arriving = the writer keeps waiting.
      for (;;) {
        if (o.signal?.aborted) throw aborted()
        const renders = await d.queue()
        if (!renders) break
        say({ phase: 'waiting', renders })
        await d.sleep(POLL_MS)
      }
      const out = await exclusive(inLock)
      if (out !== AGAIN) return out as T
    }
  })()
}

/**
 * Runs a ComfyUI submit inside the GPU lock (§4.1.1). Always `submit(null)` since 2026-12-18: a local writer server
 * that still holds the GPU is warned about, not refused. The `refusal` argument stays for the callers' own handling.
 */
export function guarded<T>(submit: (refusal: string | null) => Promise<T>, over: Partial<TurnDeps> = {}): Promise<T> {
  const d = { ...defaults(), ...over }
  if (!d.on()) return submit(null)
  return exclusive(async () => {
    await d.unloadAll().catch(() => undefined)
    const holder = (await d.localServers().catch(() => []))[0]
    if (holder) d.warn(`${holder.kind} (${holder.address}) still holds GPU memory: renders may be slower or run out of memory until it is closed`)
    return submit(null)
  })
}

/** The guard alone: null = go, else the refusal. Waits for a running turn first. */
export const gpuGuard = (over: Partial<TurnDeps> = {}) => guarded(async (refusal) => refusal, over)

// —— The real PC ——

const post = (url: string, body: unknown) => fetch(url, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(PROBE_MS * 6),
})
const lmsUnloadAll = () => runFile(lmsCliPath(os.homedir(), process.platform), ['unload', '--all'], 15_000).then(() => undefined)

const serverCache = ((globalThis as unknown as { __raccoonLocalServers?: { at: number; list: { kind: string; address: string }[] } })
  .__raccoonLocalServers ??= { at: 0, list: [] })

async function findLocalServers(s: WriterSettings): Promise<{ kind: string; address: string }[]> {
  if (Date.now() - serverCache.at < 5000) return serverCache.list
  const candidates = [
    ...PROBE_PORTS.map((p) => ({ address: probeAddress(p.port), kind: p.kind as string | undefined, apiKey: undefined as string | undefined })),
    ...s.aiServers.filter((x) => isLocalUrl(x.address)).map((x) => ({ address: x.address, kind: undefined, apiKey: x.apiKey })),
  ]
  const found = await Promise.all(candidates.map(async (c) => {
    const r = await listServerModels(c.address, fetch, PROBE_MS, c.apiKey)
    return r && !r.needsKey && r.models.length ? { kind: c.kind ?? r.kind, address: c.address } : null
  }))
  serverCache.list = found.filter((x): x is { kind: string; address: string } => x !== null)
  serverCache.at = Date.now()
  return serverCache.list
}

const warned = new Map<string, number>()

function defaults(): TurnDeps {
  return {
    // RACCOON_GPU_TURNS=off (set for the tests) keeps a run from probing or unloading the real writers on this PC.
    on: () => process.env.RACCOON_GPU_TURNS !== 'off' && getSettings().gpuTurns,
    settings: () => getSettings(),
    queue: async () => {
      try {
        const res = await fetch(`${getComfyUIBase()}/queue`, { cache: 'no-store', signal: AbortSignal.timeout(PROBE_MS * 6) })
        const q = (await res.json()) as { queue_running?: unknown[]; queue_pending?: unknown[] }
        return (q.queue_running?.length ?? 0) + (q.queue_pending?.length ?? 0)
      } catch {
        return 0 // ComfyUI down: nothing of it holds the GPU
      }
    },
    free: async () => {
      await post(`${getComfyUIBase()}/free`, { unload_models: true, free_memory: true }).catch(() => undefined)
      forgetLoaded()
    },
    unload: async (ref) => {
      if (ref.kind === 'ollama') await post(`${getSettings().ollamaBaseUrl}/api/generate`, { model: ref.model, keep_alive: 0 })
      else if (ref.kind === 'lmstudio') await lmsUnloadAll()
    },
    unloadAll: async () => {
      const url = getSettings().ollamaBaseUrl
      await Promise.all([
        isLocalUrl(url) && (async () => {
          const ps = (await (await fetch(`${url}/api/ps`, { signal: AbortSignal.timeout(PROBE_MS) })).json()) as { models?: { name?: string }[] }
          await Promise.all((ps.models ?? []).filter((m) => m.name).map((m) => post(`${url}/api/generate`, { model: m.name, keep_alive: 0 })))
        })().catch(() => undefined),
        (async () => { if (await probeLms(currentLmsPort(), fetch, PROBE_MS)) await lmsUnloadAll() })().catch(() => undefined),
      ])
    },
    localServers: () => findLocalServers(getSettings()),
    warn: (message) => {
      // ponytail: once per message per 10 min, so a queue of renders writes one line, not one each
      if (Date.now() - (warned.get(message) ?? 0) < 600_000) return
      warned.set(message, Date.now())
      log('warn', 'generation', message)
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  }
}

const refused = (message: string) =>
  new Response(JSON.stringify({ error: message }), { status: 409, headers: { 'Content-Type': 'application/json' } })

/** `fetch(url, init)` to ComfyUI's `/prompt` inside the GPU guard; a refusal answers 409 `{ error }` without posting. */
export const guardedPost = (url: string, init: RequestInit, over: Partial<TurnDeps> = {}): Promise<Response> =>
  guarded((refusal) => (refusal ? Promise.resolve(refused(refusal)) : fetch(url, init)), over)

/** `submit()` inside the GPU guard, or the refusal as a 409 Response. */
export const guardedSubmit = (submit: () => Promise<Response>, over: Partial<TurnDeps> = {}): Promise<Response> =>
  guarded((refusal) => (refusal ? Promise.resolve(refused(refusal)) : submit()), over)
