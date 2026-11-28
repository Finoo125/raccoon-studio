import { comboOptions } from '@/lib/models/installed'
import type { Installed } from './image-tasks'

/** Each list of `Installed`: the loader node and the combo input ComfyUI offers the files in. */
const LISTS: [keyof Installed, string, string][] = [
  ['unet', 'UNETLoader', 'unet_name'],
  ['checkpoint', 'CheckpointLoaderSimple', 'ckpt_name'],
  ['lora', 'LoraLoaderModelOnly', 'lora_name'],
  ['vae', 'VAELoader', 'vae_name'],
  ['textEncoder', 'CLIPLoader', 'clip_name'],
  ['upscale', 'UpscaleModelLoader', 'model_name'],
  ['swap', 'ReActorFaceSwap', 'swap_model'],
]

/** A ComfyUI that accepts connections and never answers must read as "down", not hang Film Studio. */
export const COMFY_READ_TIMEOUT_MS = 10_000

/**
 * The model files ComfyUI offers, in its own names. A node pack that is not
 * loaded lists nothing (ReActor missing → no swap model). Throws when ComfyUI
 * cannot be read.
 */
export async function readInstalled(base: string, fetcher: typeof fetch = fetch): Promise<Installed> {
  const lists = await Promise.all(LISTS.map(async ([, node, field]) => {
    const res = await fetcher(`${base}/object_info/${node}`, { cache: 'no-store', signal: AbortSignal.timeout(COMFY_READ_TIMEOUT_MS) })
    if (!res.ok) throw new Error(`/object_info/${node} answered ${res.status}`)
    return comboOptions(await res.json(), node, field)
  }))
  return Object.fromEntries(LISTS.map(([key], i) => [key, lists[i]])) as unknown as Installed
}
