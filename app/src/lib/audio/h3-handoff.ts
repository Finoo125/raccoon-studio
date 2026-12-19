import type { StudioPrefill } from '@/lib/generation/studio-store'
import { H3_MAX_DURATION_S } from '@/lib/workflows/minimax-h3'
import type { Language } from './voxcpm'
import type { Voice } from './voices'
import type { VideoGenerationParams } from '@/types/video-workflow'

/** H3 starts an exact line 0.2–2 s into the clip (measured 2026-11-30), so the clip is the line plus this. */
export const LINE_LEAD_S = 1.5
export const MAX_LINE_S = H3_MAX_DURATION_S - LINE_LEAD_S

/**
 * A prefill's sounds with their roles: sounds that arrive without roles (a Gallery send, the helper, an older job) drop
 * the roles the form still holds, or an old exact line would be laid on a different sound. Every video prefill merges
 * through it.
 */
export function rolesFollowSounds<P extends Partial<VideoGenerationParams>>(incoming: P): P {
  return incoming.refAudios !== undefined && incoming.refAudioRoles === undefined ? { ...incoming, refAudioRoles: undefined } : incoming
}

/** "Use as H3 voice": reference mode with the voice's stereo 32 kHz copy as a timbre reference. */
export function voicePrefill(v: Pick<Voice, 'h3Sample'>): StudioPrefill {
  return { workflowId: 'minimax-h3', params: { mode: 'ref2v', refAudios: [v.h3Sample], refAudioRoles: [{ kind: 'voice' }] } }
}

/** "Exact line → H3": the kept take (already stereo 32 kHz, `/api/audio/for-h3`) reused as it is, lip-synced. */
export function linePrefill(
  t: { input: string; seconds: number; words: string; language: Language },
  picture?: string,
): StudioPrefill | { problem: string } {
  if (t.seconds > MAX_LINE_S) return { problem: `H3 makes clips up to ${H3_MAX_DURATION_S} s: keep the line under ${MAX_LINE_S} s.` }
  return {
    workflowId: 'minimax-h3',
    params: {
      mode: 'ref2v',
      durationSeconds: Math.ceil(t.seconds + LINE_LEAD_S),
      refAudios: [t.input],
      refAudioRoles: [{ kind: 'line', words: t.words, language: t.language }],
      ...(picture ? { refImages: [picture] } : {}),
    },
  }
}
