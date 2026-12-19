import { describe, it, expect, vi } from 'vitest'
import { onFilmMessage, filmProgress, setFilmPromptEnd } from './progress'
import type { WSMessageType } from '@/types/comfyui'

describe('film progress', () => {
  it('keeps step progress per prompt', () => {
    onFilmMessage({ type: 'progress', data: { prompt_id: 'p1', value: 3, max: 8 } })
    expect(filmProgress('p1')).toEqual({ value: 3, max: 8 })
    expect(filmProgress('other')).toBeUndefined()
  })

  it('drops the progress when the prompt ends', () => {
    onFilmMessage({ type: 'progress', data: { prompt_id: 'p2', value: 1, max: 8 } })
    onFilmMessage({ type: 'executing', data: { prompt_id: 'p2', node: null } })
    expect(filmProgress('p2')).toBeUndefined()
  })
})

describe('a prompt ComfyUI is done with', () => {
  it('is told once its history is stored ("executing" nothing), not on its other endings', async () => {
    const told = vi.fn()
    setFilmPromptEnd(told)
    onFilmMessage({ type: 'execution_success' as WSMessageType, data: { prompt_id: 'p9' } })
    onFilmMessage({ type: 'executing', data: { prompt_id: 'p9', node: '3' } })
    await new Promise((r) => setTimeout(r, 5))
    expect(told).not.toHaveBeenCalled()
    onFilmMessage({ type: 'executing', data: { prompt_id: 'p9', node: null } })
    await new Promise((r) => setTimeout(r, 5))
    expect(told).toHaveBeenCalledWith('p9')
  })
})
