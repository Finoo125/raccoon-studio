import type { StarterFile } from '@/lib/models/starter'
import { comboOptions } from '@/lib/models/installed'

/** VoxCPM2 (OpenBMB, Apache-2.0): the loader lists `models/voxcpm/<dir>` holding these. */
export const VOXCPM2_DIR = 'VoxCPM2'
const HF = 'https://huggingface.co/openbmb/VoxCPM2/resolve/main'
const file = (name: string, sizeMb: number): StarterFile => ({ name, folder: `voxcpm/${VOXCPM2_DIR}`, url: `${HF}/${name}`, sizeMb })

export const VOXCPM2_FILES: StarterFile[] = [
  file('model.safetensors', 4580),
  file('audiovae.pth', 377),
  file('tokenizer.json', 3.7),
  file('tokenizer_config.json', 0.01),
  file('special_tokens_map.json', 0.01),
  file('config.json', 0.01),
]

export type VoiceEngineState = 'no-pack' | 'no-model' | 'ready' | 'unknown'

/**
 * What `/object_info/RaccoonVoxCPMLoader` says: null = ComfyUI did not answer (unknown, never "missing");
 * `{}` = ComfyUI runs without the voice nodes (Repair re-copies packs; a stale install lacks them).
 */
export function voiceEngineState(objectInfo: unknown): VoiceEngineState {
  if (!objectInfo || typeof objectInfo !== 'object') return 'unknown'
  if (!('RaccoonVoxCPMLoader' in objectInfo)) return 'no-pack'
  return comboOptions(objectInfo, 'RaccoonVoxCPMLoader', 'model_dir').includes(VOXCPM2_DIR) ? 'ready' : 'no-model'
}
