import { describe, it, expect, beforeEach } from 'vitest'
import { useQueueStore } from './queue'
import { onComfyMessage, onComfyPreview } from './useGenerationWebSocket'
import type { WSMessage } from '@/types/comfyui'

const job = (promptId: string) => useQueueStore.getState().jobs.find((j) => j.promptId === promptId)!
const add = (promptId: string) => useQueueStore.getState().addJob(promptId, 'w', 'W', 'p', {} as never)

describe('the generation websocket handlers', () => {
  beforeEach(() => useQueueStore.setState({ jobs: [] }))

  // ComfyUI's WebSocket is direct, the /prompt answer goes through the Next
  // proxy, so execution_start often arrives before the job exists (measured
  // 2026-11-27: 50 ms early on every Edit render). The job then sat 'pending'
  // for its whole run: no live preview, no ETA.
  it('marks a job running on the first frame it can match, when execution_start came too early', () => {
    add('p1')
    onComfyMessage({ type: 'executing', data: { prompt_id: 'p1', node: 'm:unet' } } as WSMessage)
    expect(job('p1').status).toBe('running')
    expect(job('p1').startedAt).toBeTypeOf('number')
  })

  it('replays the frames of a run that finished before its job existed (a Regenerate served from the cache)', () => {
    onComfyMessage({ type: 'execution_start', data: { prompt_id: 'p1' } } as WSMessage)
    onComfyMessage({ type: 'executed', data: { prompt_id: 'p1', node: '9',
      output: { images: [{ filename: 'a.png', subfolder: '', type: 'output' }] } } } as WSMessage)
    add('p1')
    expect(job('p1').status).toBe('done')
    expect(job('p1').outputImages?.[0]).toContain('a.png')
  })

  it('finishes an audio job on its SaveAudio output, without touching the canvas', async () => {
    const { useStudioStore } = await import('@/lib/generation/studio-store')
    useStudioStore.getState().setActiveImage('before.png')
    useQueueStore.getState().addJob('a1', 'voxcpm2', 'VoxCPM2', 'Hi.', {} as never, 'audio')
    onComfyMessage({ type: 'executed', data: { prompt_id: 'a1', node: 'a:save',
      output: { audio: [{ filename: 't_00001_.flac', subfolder: 'audio/GenerateAudio/2026-12-01', type: 'output' }] } } } as WSMessage)
    expect(job('a1').status).toBe('done')
    expect(job('a1').outputImages[0]).toContain('t_00001_.flac')
    expect(useStudioStore.getState().activeImageUrl).toBe('before.png')
  })

  it('does not finish an image job on an audio output', () => {
    add('p1')
    onComfyMessage({ type: 'executed', data: { prompt_id: 'p1', node: 'x',
      output: { audio: [{ filename: 't.flac', subfolder: '', type: 'output' }] } } } as WSMessage)
    expect(job('p1').status).not.toBe('done')
  })

  it('still marks a job running on execution_start', () => {
    add('p1')
    onComfyMessage({ type: 'execution_start', data: { prompt_id: 'p1' } } as WSMessage)
    expect(job('p1').status).toBe('running')
  })

  it('gives a preview to the job its prompt id names, not to another running job', () => {
    add('old')
    useQueueStore.getState().updateJob(job('old').id, { status: 'running' })
    add('p1')
    onComfyPreview(new Blob([new Uint8Array([1])]), 'p1')
    expect(job('p1').livePreview).toMatch(/^blob:/)
    expect(job('old').livePreview).toBeUndefined()
  })

  it('gives a preview without a prompt id (LTX video previewer) to the running job', () => {
    add('p1')
    useQueueStore.getState().updateJob(job('p1').id, { status: 'running' })
    onComfyPreview(new Blob([new Uint8Array([1])]))
    expect(job('p1').livePreview).toMatch(/^blob:/)
  })
})
