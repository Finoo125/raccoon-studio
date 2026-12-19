import type { ComfyUIPrompt } from '@/types/comfyui'
import { H3_VIDEO_VAE } from './minimax-h3'

/** The most photos a RefMod takes (RaccoonH3RefModCreate's slots): about 1k reference tokens each at 1024 px. */
export const REFMOD_MAX_PHOTOS = 4

/**
 * The graph that creates (or rebuilds) a RefMod: each photo a `LoadImage` into its own slot of
 * `RaccoonH3RefModCreate`, encoded with the video VAE the H3 graph loads. No photos = rebuild from the ones it
 * stored, after an H3 VAE change. Node ids use a `rm:` prefix.
 */
export function buildRefModPrompt({ name, photos }: { name: string; photos: string[] }): ComfyUIPrompt {
  if (photos.length > REFMOD_MAX_PHOTOS) throw new Error(`A RefMod takes at most ${REFMOD_MAX_PHOTOS} photos`)
  const wf: ComfyUIPrompt = { 'rm:vae': { class_type: 'VAELoader', inputs: { vae_name: H3_VIDEO_VAE } } }
  const inputs: Record<string, unknown> = { name, vae: ['rm:vae', 0] }
  photos.forEach((image, i) => {
    wf[`rm:img${i}`] = { class_type: 'LoadImage', inputs: { image } }
    inputs[`image_${i + 1}`] = [`rm:img${i}`, 0]
  })
  wf['rm:create'] = { class_type: 'RaccoonH3RefModCreate', inputs } as ComfyUIPrompt[string]
  return wf
}
