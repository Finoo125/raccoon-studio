import { describe, it, expect, vi } from 'vitest'
import { filmWrite, filmWriters } from './write'
import { WRITER_RULES } from '@/lib/prompt-builder/enhance'
import { WriterTimeout } from '@/lib/prompt-builder/writer'
import type { Phase } from '@/lib/ai-writers/gpu-turn'
import type { WriterRef } from '@/lib/ai-writers/writer-id'
import type { ScanResult } from '@/lib/ai-writers/types'

const ok = (text = '[]') => ({ write: vi.fn(async (...args: unknown[]) => { void args; return text }), ensure: vi.fn(async () => {}) })
const body = (over: Record<string, unknown> = {}) => ({ writer: 'ollama:qwen3.5:9b', system: 'Write ideas.', user: 'The path', ...over })

describe('filmWrite', () => {
  it('refuses a missing writer, empty user, system over 8000 or user over 24000, long or not', async () => {
    const d = ok()
    for (const b of [null, body({ writer: '' }), body({ writer: 'nope' }), body({ user: '  ' }), body({ system: 3 }),
      body({ system: 'x'.repeat(8001) }), body({ user: 'x'.repeat(24001) })]) {
      expect(await filmWrite(b, d)).toMatchObject({ status: 400 })
    }
    expect(d.write).not.toHaveBeenCalled()
    expect(await filmWrite(body({ system: 'x'.repeat(8000), user: 'x'.repeat(24000) }), d)).toEqual({ text: '[]' })
    expect(d.write.mock.calls[0][2]).toEqual({})
  })

  it('a long write allows a system of 8000 and a user of 24000', async () => {
    const d = ok()
    expect(await filmWrite(body({ long: true, system: 'x'.repeat(8000), user: 'x'.repeat(24000) }), d)).toEqual({ text: '[]' })
    expect(await filmWrite(body({ long: true, user: 'x'.repeat(24001) }), d)).toMatchObject({ status: 400 })
    expect(await filmWrite(body({ long: true, system: 'x'.repeat(8001) }), d)).toMatchObject({ status: 400 })
    expect(d.write.mock.calls[0][2]).toEqual({ long: true })
  })

  it('writes inside a GPU turn and passes its phases and the abort on', async () => {
    const seen: unknown[] = []
    const ctl = new AbortController()
    const calls: { ref: WriterRef; signal?: AbortSignal }[] = []
    async function turn<T>(ref: WriterRef, write: (signal?: AbortSignal) => Promise<T>, o: { onPhase?: (p: Phase) => void; signal?: AbortSignal }): Promise<T> {
      calls.push({ ref, signal: o.signal })
      o.onPhase?.({ phase: 'freeing' })
      return write(o.signal)
    }
    const writer = ok('story')
    expect(await filmWrite(body(), { ...writer, turn }, { onPhase: (p) => seen.push(p), signal: ctl.signal })).toEqual({ text: 'story' })
    expect(writer.write.mock.calls[0][2]).toMatchObject({ signal: ctl.signal })
    expect(calls).toEqual([{ ref: { kind: 'ollama', model: 'qwen3.5:9b' }, signal: ctl.signal }])
    expect(seen).toEqual([{ phase: 'freeing' }])
  })

  it("appends Raccoon's rules to the system text", async () => {
    const d = ok()
    await filmWrite(body(), d)
    const [id, messages] = d.write.mock.calls[0] as unknown as [string, { role: string; content: string }[]]
    expect(id).toBe('ollama:qwen3.5:9b')
    expect(messages[0].role).toBe('system')
    expect(messages[0].content.startsWith('Write ideas.')).toBe(true)
    expect(messages[0].content.endsWith(WRITER_RULES.join(' '))).toBe(true)
    expect(WRITER_RULES.length).toBeGreaterThan(1)
    expect(messages[1]).toEqual({ role: 'user', content: 'The path' })
  })

  it('a switched-off writer is started first', async () => {
    const order: string[] = []
    const d = { ensure: vi.fn(async () => { order.push('ensure') }), write: vi.fn(async () => { order.push('write'); return 'x' }) }
    await filmWrite(body(), d)
    expect(order).toEqual(['ensure', 'write'])
    expect(d.ensure.mock.calls[0]).toEqual([{ kind: 'ollama', model: 'qwen3.5:9b' }])
  })

  it("timeout is 504, other failures 502 with Raccoon's words", async () => {
    expect(await filmWrite(body({ writer: 'builtin' }), { ensure: async () => {}, write: async () => { throw new WriterTimeout('The writer took too long') } }))
      .toEqual({ error: 'The writer took too long', status: 504 })
    expect(await filmWrite(body(), { ensure: async () => {}, write: async () => { throw new Error('fetch failed') } }))
      .toEqual({ error: 'Ollama is not running. Start it, or choose another writer.', status: 502 })
    expect(await filmWrite(body(), { ensure: async () => { throw new Error('fetch failed') }, write: async () => 'x' }))
      .toMatchObject({ status: 502 })
  })

  it('drops think blocks and keeps the rest whole', async () => {
    expect(await filmWrite(body(), ok('<think>[1]</think>\nHere:\n\n[{"a":1}]'))).toEqual({ text: 'Here:\n\n[{"a":1}]' })
    expect(await filmWrite(body(), ok('<think>nothing'))).toEqual({ error: 'The writer returned nothing: try again', status: 502 })
  })
})

describe('filmWriters', () => {
  it("lists Raccoon's writers, the built-in one as basic", async () => {
    const scan = {
      builtin: { state: 'ready' }, comfyui: false,
      ollama: { state: 'off', canStart: true, version: '', models: [{ id: 'ollama:qwen3.5:9b', name: 'qwen3.5:9b', sizeGb: 6.6, tags: [] }] },
      lmstudio: { state: 'missing', models: [] }, servers: [], gpu: null, disk: null,
    } as unknown as ScanResult
    expect(await filmWriters(async () => scan)).toEqual({ writers: [
      { id: 'builtin', label: 'Built-in writer (basic)', off: true },
      { id: 'ollama:qwen3.5:9b', label: 'Ollama: qwen3.5:9b', off: true },
    ] })
  })
})
