import { describe, it, expect, vi, afterEach } from 'vitest'
import { submitPrompt } from './submit'

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

afterEach(() => vi.unstubAllGlobals())

describe('submitPrompt', () => {
  it('returns the prompt id on a clean accept', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok({ prompt_id: 'p1', number: 1, node_errors: {} })))
    await expect(submitPrompt({ prompt: {}, client_id: 'c' })).resolves.toBe('p1')
  })

  it('throws on HTTP error with the body text', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('invalid prompt', { status: 400 })))
    await expect(submitPrompt({ prompt: {} })).rejects.toThrow('invalid prompt')
  })

  it('treats a 200 with node_errors as failure and dequeues the partial job', async () => {
    // ComfyUI accepts a graph whose render branch failed validation (e.g. a
    // model file is missing) as long as any output node validates — the video
    // output is silently dropped. That must surface as an error.
    const fetchMock = vi.fn().mockResolvedValue(
      ok({
        prompt_id: 'p2',
        number: 2,
        node_errors: {
          '1084': {
            class_type: 'VAELoader',
            errors: [{ message: 'Value not in list', details: "vae_name: 'taeltx2_3.safetensors' not in []" }],
          },
        },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await expect(submitPrompt({ prompt: {} })).rejects.toThrow(/VAELoader.*Value not in list.*taeltx2_3/)
    const dequeue = fetchMock.mock.calls.find(([url]) => url === '/api/comfyui/queue')
    expect(dequeue).toBeTruthy()
    expect(JSON.parse(dequeue![1].body as string)).toEqual({ delete: ['p2'] })
  })

  it('leaves the flush to the server (postPrompt), so it never posts /free itself', async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(ok({ prompt_id: 'p', number: 1, node_errors: {} })),
    )
    vi.stubGlobal('fetch', fetchMock)
    const h3 = { prompt: { '5': { class_type: 'MiniMaxH3ImageToVideo', inputs: {} } } }
    await submitPrompt(h3)
    await submitPrompt(h3)
    await submitPrompt({ prompt: { '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'b.safetensors' } } } })
    expect(fetchMock.mock.calls.filter(([u]) => u === '/api/comfyui/free')).toHaveLength(0)
  })
})
