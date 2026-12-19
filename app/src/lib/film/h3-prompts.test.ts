import { describe, expect, it, vi } from 'vitest'
import { filmH3Finalize, filmH3Messages, filmH3Write, h3Body, writerSees, type H3Deps } from './h3-prompts'
import type { FilmVideoPrefill } from './prefills'

const pics: Record<string, string> = { 'film/start.png': 'START-B64', 'film/end.png': 'END-B64' }
const read = (file: string) => pics[file] ?? null
const scene: FilmVideoPrefill = {
  prompt: 'Mara unrolls the wet letter. <d>[English] You were going to leave.</d>', durationSeconds: 10, orientation: 'landscape',
  references: [{ file: 'film/sheet.png', role: 'character' }, { file: 'film/face.png', role: 'face' }],
  start: { file: 'film/start.png', width: 1280, height: 720 }, end: { file: 'film/end.png', width: 1280, height: 720 },
  voiceSample: 'film/voice.wav',
}

describe('h3Body: the writer is told the render the prefill makes', () => {
  it('reference mode: the roles, the voice, both keyframes shown in order, one shot', () => {
    const b = h3Body(scene, read) as Record<string, unknown>
    expect(b).toMatchObject({ video_model: 'minimax-h3', video_mode: 'ref2v', user_intent: scene.prompt, single_shot: true })
    const rc = b.ref_counts as { images: number; audios: number; image_roles: string[]; keyframes: { slot: string; at_s: number }[] }
    expect(rc.images).toBe(2)
    expect(rc.image_roles).toEqual(['character', 'face'])
    expect(rc.audios).toBe(1)
    expect(rc.keyframes.map((k) => k.slot)).toEqual(['start', 'end'])
    expect(rc.keyframes[0].at_s).toBe(0)
    expect(rc.keyframes[1].at_s).toBeGreaterThan(9)
    expect(b.image_b64).toEqual(['START-B64', 'END-B64'])
  })

  it("the writer's own presets stay the form's defaults; the duration is the one that renders", () => {
    const b = h3Body(scene, read) as Record<string, unknown>
    expect(b).toMatchObject({ environment: 'None — LLM decides', scenario: "None — user's prompt decides", camera_move: 'None', pov: false })
    expect(b.duration_s).toBe(10)
  })

  it('pov: whose eyes the camera is (POV films); off without it', async () => {
    expect(h3Body(scene, read, null, 'male')).toMatchObject({ pov: true, pov_gender: 'male' })
    expect(await filmH3Messages({ prefill: scene, pov: 'mine' }, { unlocked: async () => true })).toEqual({ error: 'pov is male or female', status: 400 })
  })
  it('a start picture alone is i2v with that picture', () => {
    const b = h3Body({ ...scene, references: [], end: undefined, voiceSample: undefined }, read) as Record<string, unknown>
    expect(b.video_mode).toBe('i2v')
    expect(b.image_b64).toBe('START-B64')
  })

  it('a picture it cannot read, or a continued take, is an error, never a blind write', () => {
    expect(h3Body({ ...scene, end: { file: 'film/gone.png', width: 1, height: 1 } }, read)).toEqual({ error: 'Could not read the end picture' })
    expect(h3Body({ ...scene, start: undefined, continueFrom: 'video/a.mp4' }, read)).toHaveProperty('error')
  })
})

const sse = (...events: object[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''))
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status })
type Call = { url: string; body: Record<string, unknown> }
function deps(answer: (url: string) => Response | Promise<Response>, over: Partial<H3Deps> = {}) {
  const calls: Call[] = []
  const d: Partial<H3Deps> = {
    unlocked: async () => true, point: vi.fn(async () => null), sees: async () => true, comfy: () => 'http://comfy', readInput: read,
    settings: () => null, voice: (id) => (id === VOICE ? 'film/voice.wav' : null),
    turn: (_ref, write, o) => write(o.signal),
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) })
      return answer(url)
    }) as unknown as typeof fetch,
    ...over,
  }
  return { d, calls }
}
const VOICE = '0f8b2c1e-3a4d-4e5f-8a9b-0c1d2e3f4a5b'
const { voiceSample: _sample, ...picked } = scene
void _sample
const sent: FilmVideoPrefill = { ...picked, voice: VOICE }
const LOCKED = { error: 'Raccoon’s Prompt Helper add-on is locked', feature: 'prompt-builder', status: 403 }

describe('the three gated calls', () => {
  it('locked: 403 naming the add-on, nothing asked of ComfyUI or the writer', async () => {
    const { d, calls } = deps(() => sse({ type: 'done', prompt: 'x' }), { unlocked: async (f) => f !== 'prompt-builder' })
    expect(await filmH3Write({ prefill: sent, writer: 'ollama:gemma3:27b' }, d)).toEqual(LOCKED)
    expect(await filmH3Messages({ prefill: sent }, d)).toEqual(LOCKED)
    expect(await filmH3Finalize({ prefill: sent, text: 'x' }, d)).toEqual(LOCKED)
    expect(calls).toEqual([])
    expect(d.point).not.toHaveBeenCalled()
  })

  it('no writer, a bad prefill or a voice Raccoon no longer has: 400', async () => {
    const { d } = deps(() => sse({ type: 'done', prompt: 'x' }))
    expect(await filmH3Write({ prefill: sent, writer: '' }, d)).toMatchObject({ status: 400, error: 'Pick a writer first' })
    expect(await filmH3Write({ prefill: { ...sent, durationSeconds: 'x' }, writer: 'ollama:a' }, d)).toMatchObject({ status: 400 })
    expect(await filmH3Messages({ prefill: { ...sent, voice: '1f8b2c1e-3a4d-4e5f-8a9b-0c1d2e3f4a5b' } }, d)).toMatchObject({ status: 400 })
    expect(await filmH3Finalize({ prefill: sent, text: 3 }, d)).toMatchObject({ status: 400 })
  })

  it("write: points the node at the writer, inside the GPU turn streams the node's script", async () => {
    const turn = vi.fn((_ref: unknown, write: (s?: AbortSignal) => Promise<unknown>, o: { signal?: AbortSignal }) => write(o.signal))
    const { d, calls } = deps(() => sse({ type: 'status', msg: 'Writing script…' }, { type: 'delta', text: 'Mara' }, { type: 'done', prompt: 'THE SCRIPT' }),
      { turn: turn as unknown as H3Deps['turn'] })
    expect(await filmH3Write({ prefill: sent, writer: 'ollama:gemma3:27b' }, d)).toEqual({ prompt: 'THE SCRIPT' })
    expect(d.point).toHaveBeenCalledWith({ kind: 'ollama', model: 'gemma3:27b' })
    expect(turn).toHaveBeenCalledTimes(1)
    expect(calls[0].url).toBe('http://comfy/rvn/generate_stream')
    expect(calls[0].body).toMatchObject({ video_mode: 'ref2v', user_intent: scene.prompt, image_b64: ['START-B64', 'END-B64'] })
    expect((calls[0].body.ref_counts as { audios: number }).audios).toBe(1)
  })

  it("write: the node's error, an empty script, a refused writer, a writer too slow", async () => {
    const w = (d: Partial<H3Deps>) => filmH3Write({ prefill: sent, writer: 'ollama:gemma3:27b' }, d)
    expect(await w(deps(() => sse({ type: 'error', msg: 'Keyframes need an mmproj (vision) file' })).d))
      .toEqual({ error: 'Keyframes need an mmproj (vision) file', status: 502 })
    expect(await w(deps(() => sse({ type: 'done', prompt: '' })).d)).toEqual({ error: 'The writer sent back no script', status: 502 })
    expect(await w(deps(() => json({ error: 'I2V needs an image' }, 400)).d)).toEqual({ error: 'I2V needs an image', status: 502 })
    expect(await w(deps(() => sse(), { point: async () => ({ error: 'That AI server isn’t in the list any more. Scan again.', status: 400 }) }).d))
      .toEqual({ error: 'That AI server isn’t in the list any more. Scan again.', status: 400 })
    const stuck = deps(() => new Promise<Response>(() => {}), { timeoutMs: 20 })
    stuck.d.fetch = ((_url: string, init: RequestInit) => new Promise((_res, rej) => init.signal!.addEventListener('abort', () => rej(init.signal!.reason)))) as unknown as typeof fetch
    expect(await w(stuck.d)).toMatchObject({ status: 504 })
  })

  it('write: the node is pointed inside the GPU turn, so nothing switches it between the point and the write', async () => {
    const order: string[] = []
    const { d } = deps(() => sse({ type: 'done', prompt: 'THE SCRIPT' }), {
      point: vi.fn(async () => { order.push('point'); return null }),
      turn: ((_ref: unknown, write: (s?: AbortSignal) => Promise<unknown>, o: { signal?: AbortSignal }) => { order.push('turn'); return write(o.signal) }) as unknown as H3Deps['turn'],
    })
    expect(await filmH3Write({ prefill: sent, writer: 'ollama:gemma3:27b' }, d)).toEqual({ prompt: 'THE SCRIPT' })
    expect(order).toEqual(['turn', 'point'])
  })

  it("write: a writer that can't see pictures is refused for a video with pictures, before the GPU turn; without pictures it writes", async () => {
    const turn = vi.fn((_ref: unknown, write: (s?: AbortSignal) => Promise<unknown>, o: { signal?: AbortSignal }) => write(o.signal))
    const { d, calls } = deps(() => sse({ type: 'done', prompt: 'THE SCRIPT' }), { sees: async () => false, turn: turn as unknown as H3Deps['turn'] })
    const out = await filmH3Write({ prefill: sent, writer: 'ollama:mistral:7b' }, d)
    expect(out).toMatchObject({ status: 400 })
    expect((out as { error: string }).error).toMatch(/mistral:7b can.t see pictures \(vision\)/)
    expect(turn).not.toHaveBeenCalled()
    expect(calls).toEqual([])
    const { start: _s, end: _e, ...noPictures } = sent
    void _s; void _e
    expect(await filmH3Write({ prefill: noPictures, writer: 'ollama:mistral:7b' }, d)).toEqual({ prompt: 'THE SCRIPT' })
  })

  it("writerSees: Ollama's and LM Studio's own word on vision; anything unknown may try", async () => {
    const answer = (body: object, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }))
    const env = (f: ReturnType<typeof answer>) => ({ fetch: f as unknown as typeof fetch, ollamaBaseUrl: 'http://ollama', lmsPort: 1234 })
    const text = answer({ capabilities: ['completion', 'tools'] })
    expect(await writerSees({ kind: 'ollama', model: 'weird:24b' }, env(text))).toBe(false)
    expect(text).toHaveBeenCalledWith('http://ollama/api/show', expect.objectContaining({ method: 'POST', body: JSON.stringify({ model: 'weird:24b' }) }))
    expect(await writerSees({ kind: 'ollama', model: 'gemma4' }, env(answer({ capabilities: ['completion', 'vision'] })))).toBe(true)
    expect(await writerSees({ kind: 'ollama', model: 'old' }, env(answer({ modelfile: '' })))).toBe(true)
    const llm = answer({ id: 'qwen', type: 'llm' })
    expect(await writerSees({ kind: 'lmstudio', model: 'qwen' }, env(llm))).toBe(false)
    expect(llm).toHaveBeenCalledWith('http://127.0.0.1:1234/api/v0/models/qwen', expect.anything())
    expect(await writerSees({ kind: 'lmstudio', model: 'qwen-vl' }, env(answer({ type: 'vlm' })))).toBe(true)
    expect(await writerSees({ kind: 'lmstudio', model: 'x' }, env(answer({}, 404)))).toBe(true)
  })

  it("messages: the node's system, messages and token budget, or its refusal", async () => {
    const user = { role: 'user', content: [{ type: 'text', text: 'U' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,START-B64' } }] }
    const { d, calls } = deps(() => json({ ok: true, system: 'SYS', messages: [{ role: 'system', content: 'SYS' }, user], max_tokens: 1800, need_vision: true }))
    // The pictures stay out of the answer: a writer outside ComfyUI is sent its own copies (several MB each way otherwise).
    expect(await filmH3Messages({ prefill: sent }, d)).toEqual({ system: 'SYS', messages: [{ role: 'system', content: 'SYS' }, { role: 'user', content: [{ type: 'text', text: 'U' }] }], maxTokens: 1800 })
    expect(calls[0].url).toBe('http://comfy/rvn/messages')
    expect(calls[0].body).toMatchObject({ video_mode: 'ref2v', image_b64: ['START-B64', 'END-B64'] })
    const no = deps(() => json({ ok: false, error: 'Some keyframe or previous-clip pictures could not be read' }, 400))
    expect(await filmH3Messages({ prefill: sent }, no.d)).toEqual({ error: 'Some keyframe or previous-clip pictures could not be read', status: 400 })
  })

  it("finalize: the text through the node's finalize, without the pictures; an empty answer stays empty", async () => {
    const readInput = vi.fn(read)
    const { d, calls } = deps(() => json({ ok: true, prompt: '' }), { readInput })
    expect(await filmH3Finalize({ prefill: sent, text: 'no description here' }, d)).toEqual({ prompt: '' })
    expect(readInput).not.toHaveBeenCalled()
    expect(calls[0].url).toBe('http://comfy/rvn/finalize')
    expect(calls[0].body).toMatchObject({ text: 'no description here', video_mode: 'ref2v', single_shot: true, duration_s: 10 })
    expect(calls[0].body).not.toHaveProperty('image_b64')
  })
})
