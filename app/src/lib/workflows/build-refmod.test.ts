import { describe, it, expect } from 'vitest'
import { buildRefModPrompt } from './build-refmod'
import { H3_VIDEO_VAE } from './minimax-h3'

describe('buildRefModPrompt', () => {
  it('feeds each photo into its own slot, with the H3 video VAE', () => {
    const wf = buildRefModPrompt({ name: 'anna', photos: ['face.png', 'face34.png'] })
    const create = Object.values(wf).find((n) => n.class_type === 'RaccoonH3RefModCreate')!
    expect(create.inputs.name).toBe('anna')
    const vae = wf[(create.inputs.vae as [string, number])[0]]
    expect(vae).toMatchObject({ class_type: 'VAELoader', inputs: { vae_name: H3_VIDEO_VAE } })
    expect([1, 2].map((i) => wf[(create.inputs[`image_${i}`] as [string, number])[0]].inputs.image)).toEqual(['face.png', 'face34.png'])
    expect(create.inputs.image_3).toBeUndefined()
  })
  it('rebuilds from the stored photos when given none', () => {
    const wf = buildRefModPrompt({ name: 'anna', photos: [] })
    expect(Object.values(wf).some((n) => n.class_type === 'LoadImage')).toBe(false)
  })
  it('takes at most four photos', () => {
    expect(() => buildRefModPrompt({ name: 'anna', photos: ['a', 'b', 'c', 'd', 'e'] })).toThrow(/4/)
  })
})
