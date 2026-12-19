import { beforeEach, describe, expect, it } from 'vitest'
import { gpuGuard, isLocalWriter, runTurn, type Phase, type TurnDeps } from './gpu-turn'

const settings = { ollamaBaseUrl: 'http://127.0.0.1:11434', aiServers: [{ id: 'sfar', address: 'http://10.0.0.5:8080' }, { id: 'snear', address: 'http://localhost:5001' }] }

/** Fake deps that record what happened, in order. */
function fake(over: Partial<TurnDeps> = {}) {
  const calls: string[] = []
  const deps: TurnDeps = {
    on: () => true,
    queue: async () => { calls.push('queue'); return 0 },
    free: async () => { calls.push('free') },
    unload: async () => { calls.push('unload') },
    unloadAll: async () => { calls.push('unloadAll') },
    localServers: async () => [],
    warn: () => {},
    sleep: async () => {},
    settings: () => settings,
    ...over,
  }
  return { calls, deps }
}

const LOCAL = { kind: 'lmstudio', model: 'q/q.gguf' } as const
const deferred = () => {
  let resolve!: (v: string) => void
  const promise = new Promise<string>((r) => { resolve = r })
  return { promise, resolve }
}

beforeEach(() => {
  delete (globalThis as { __raccoonGpuTurn?: unknown }).__raccoonGpuTurn
})

describe('isLocalWriter', () => {
  it('counts LM Studio, a local Ollama and a local server; not remote ones or the built-in writer', () => {
    expect(isLocalWriter(LOCAL, settings)).toBe(true)
    expect(isLocalWriter({ kind: 'ollama', model: 'm' }, settings)).toBe(true)
    expect(isLocalWriter({ kind: 'ollama', model: 'm' }, { ...settings, ollamaBaseUrl: 'http://192.168.1.4:11434' })).toBe(false)
    expect(isLocalWriter({ kind: 'server', server: 'snear', model: 'm' }, settings)).toBe(true)
    expect(isLocalWriter({ kind: 'server', server: 'sfar', model: 'm' }, settings)).toBe(false)
    expect(isLocalWriter({ kind: 'builtin' }, settings)).toBe(false)
  })
})

describe('runTurn', () => {
  it('waits while ComfyUI is busy, then frees, writes and unloads', async () => {
    const busy = [2, 1, 0]
    const { calls, deps } = fake({ queue: async () => { calls.push('queue'); return busy.shift() ?? 0 } })
    const phases: Phase[] = []
    const out = await runTurn(LOCAL, async () => { calls.push('write'); return 'story' }, { onPhase: (p) => phases.push(p) }, deps)
    expect(out).toBe('story')
    expect(phases).toEqual([
      { phase: 'waiting', renders: 2 }, { phase: 'waiting', renders: 1 },
      { phase: 'freeing' }, { phase: 'loading' }, { phase: 'writing' }, { phase: 'unloading' },
    ])
    expect(calls.filter((c) => c !== 'queue')).toEqual(['free', 'write', 'unload'])
  })

  it('unloads after a failed write and rethrows', async () => {
    const { calls, deps } = fake()
    await expect(runTurn(LOCAL, async () => { throw new Error('boom') }, {}, deps)).rejects.toThrow('boom')
    expect(calls).toContain('unload')
  })

  it('abort still unloads and releases the turn', async () => {
    const { calls, deps } = fake()
    const ctl = new AbortController()
    const hang = runTurn(LOCAL, () => new Promise<string>(() => {}), {
      signal: ctl.signal, onPhase: (p) => { if (p.phase === 'writing') ctl.abort() },
    }, deps)
    await expect(hang).rejects.toThrow(/abort/i)
    expect(calls).toContain('unload')
    await expect(runTurn(LOCAL, async () => 'next', {}, deps)).resolves.toBe('next')
  })

  it('Stop: the write gets the signal, and the turn holds the GPU until the write itself has ended', async () => {
    const log: string[] = []
    const { deps } = fake({ unload: async () => { log.push('unload') }, unloadAll: async () => { log.push('guard') }, sleep: () => new Promise(() => {}) })
    const ctl = new AbortController()
    const write = (signal?: AbortSignal) => new Promise<string>((_, reject) => {
      signal?.addEventListener('abort', () => setTimeout(() => { log.push('write ended'); reject(new Error('aborted')) }, 20))
    })
    const turn = runTurn(LOCAL, write, { signal: ctl.signal, onPhase: (p) => { if (p.phase === 'writing') setTimeout(() => ctl.abort(), 5) } }, deps)
    await new Promise((r) => setTimeout(r, 1)) // a render that arrives while it writes
    const guard = gpuGuard(deps)
    await expect(turn).rejects.toThrow(/abort/i)
    await guard
    expect(log).toEqual(['write ended', 'unload', 'guard'])
  })

  it('a render that arrives while a turn waits for ComfyUI goes to ComfyUI at once', async () => {
    const log: string[] = []
    let busy = 1
    const gate = deferred()
    const { deps } = fake({ queue: async () => busy, sleep: () => gate.promise.then(() => undefined), unloadAll: async () => { log.push('render') } })
    const turn = runTurn(LOCAL, async () => { log.push('write'); return 'x' }, {}, deps)
    await new Promise((r) => setTimeout(r, 5))
    const render = gpuGuard(deps).then(() => 'went')
    expect(await Promise.race([render, new Promise((r) => setTimeout(() => r('stuck'), 50))])).toBe('went')
    busy = 0
    gate.resolve('')
    await turn
    expect(log).toEqual(['render', 'write'])
  })

  it('runs one turn at a time', async () => {
    const log: string[] = []
    const { deps } = fake({ free: async () => { log.push('free') }, unload: async () => { log.push('unload') } })
    const first = deferred()
    const a = runTurn(LOCAL, () => first.promise, {}, deps)
    const b = runTurn(LOCAL, async () => 'b', {}, deps)
    await new Promise((r) => setTimeout(r, 5))
    expect(log).toEqual(['free'])
    first.resolve('a')
    await Promise.all([a, b])
    expect(log).toEqual(['free', 'unload', 'free', 'unload'])
  })

  it('takes no turn for a remote writer or with GPU turns off', async () => {
    const { calls, deps } = fake()
    await runTurn({ kind: 'server', server: 'sfar', model: 'm' }, async () => 'x', {}, { ...deps, settings: () => settings })
    const off = fake({ on: () => false })
    await runTurn(LOCAL, async () => 'x', {}, off.deps)
    expect(calls).toEqual([])
    expect(off.calls).toEqual([])
  })
})

describe('gpuGuard', () => {
  it('waits for a running turn before it answers', async () => {
    const { deps } = fake()
    const writing = deferred()
    const turn = runTurn(LOCAL, () => writing.promise, {}, deps)
    await new Promise((r) => setTimeout(r, 1)) // the turn is writing
    let answered = false
    const guard = gpuGuard(deps).then((r) => { answered = true; return r })
    await new Promise((r) => setTimeout(r, 5))
    expect(answered).toBe(false)
    writing.resolve('done')
    await turn
    expect(await guard).toBeNull()
  })

  it('unloads Ollama and LM Studio and lets the render go', async () => {
    const { calls, deps } = fake()
    expect(await gpuGuard(deps)).toBeNull()
    expect(calls).toEqual(['unloadAll'])
  })

  it('lets the render go while a local server holds the GPU, and warns', async () => {
    const warnings: string[] = []
    const { deps } = fake({
      localServers: async () => [{ kind: 'KoboldCpp', address: 'http://127.0.0.1:5001' }],
      warn: (m) => { warnings.push(m) },
    })
    expect(await gpuGuard(deps)).toBeNull()
    expect(warnings).toEqual(['KoboldCpp (http://127.0.0.1:5001) still holds GPU memory: renders may be slower or run out of memory until it is closed'])
  })

  it('does nothing with GPU turns off', async () => {
    const { calls, deps } = fake({ on: () => false, localServers: async () => [{ kind: 'KoboldCpp', address: 'x' }] })
    expect(await gpuGuard(deps)).toBeNull()
    expect(calls).toEqual([])
  })
})
