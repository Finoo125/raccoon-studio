import type { ComfyUIPrompt } from '@/types/comfyui'

/**
 * Generate Audio's one VoxCPM2 graph and the rules behind it (RaccoonAudioNodes, spec
 * `2026-11-30-generate-audio-design.md`). The clone mode is decided HERE, never in the node:
 * - a sample + its transcript, delivered as is → "ultimate" clone (likeness 0.97);
 * - any delivery, or no transcript → "controllable" clone, reference only + "(delivery)text" (0.92);
 * - no sample → voice design, "(description)text".
 * Never "(…)" with a transcript: the ultimate clone reads it aloud (measured 5.0 → 9.2 s).
 */

export type DeliveryId = 'as-is' | 'happy' | 'sad' | 'angry' | 'whisper' | 'excited' | 'tender' | 'shouting'

export const DELIVERIES: { id: DeliveryId; label: string; words: string; simple: boolean }[] = [
  { id: 'as-is', label: 'As is', words: '', simple: true },
  { id: 'happy', label: 'Happy', words: 'happy, excited, bright and fast', simple: true },
  { id: 'sad', label: 'Sad', words: 'sad, quiet and slow', simple: true },
  { id: 'angry', label: 'Angry', words: 'angry, sharp and loud', simple: true },
  { id: 'whisper', label: 'Whisper', words: 'whispering softly, breathy, intimate', simple: true },
  { id: 'excited', label: 'Excited', words: 'excited, energetic and eager', simple: true },
  { id: 'tender', label: 'Tender', words: 'tender, warm and gentle', simple: false },
  { id: 'shouting', label: 'Shouting', words: 'shouting, very loud and forceful', simple: false },
]

export interface VoiceLine {
  text: string
  seed: number
  cfg?: number
  steps?: number
  delivery?: DeliveryId
  /** Advanced's free words; win over the delivery button. */
  deliveryWords?: string
  /** A designed voice's description (no sample). */
  description?: string
  /** ComfyUI input-relative, e.g. 'voices/<id>.wav'. */
  sample?: string
  transcript?: string
  prefix: string
}

export type Language = 'English' | 'German'

/**
 * The longest line one take can speak. VoxCPM2 holds a take in an 8192-slot KV cache: the prompt (at worst one token
 * a character, CJK; ~0.3 for Latin text), a 30 s reference clip (6.25 patches a second, twice for an "As is" clone:
 * ~380) and the generation, which the model lets run to 6 patches a text token, capped at 4096 (the node's max_len).
 * At 2000 characters the worst case is ~2000 + 450 + 380 + 4096 ≈ 6.9k slots: it fits, with a runaway. Speech runs
 * ~15 characters a second, so this is ~2 min of English, and ~2 min to render a take at ~1× real time. Past ~3000
 * the cache dies mid-take ("KV cache is full"); the node checks the exact token count too.
 */
export const MAX_SPOKEN_CHARS = 2000

/** What one audio job stamps on its queue entry. */
export interface AudioJobParams {
  audioGroup: string
  voiceId?: string
  text: string
  language: Language
  delivery: DeliveryId
  deliveryWords?: string
  seed: number
  cfg: number
  steps: number
  /** New voice → Describe it: a candidate voice, not a take (kept out of the takes list). */
  design?: true
}

const deliveryWords = (l: VoiceLine): string =>
  l.deliveryWords?.trim() || DELIVERIES.find((d) => d.id === (l.delivery ?? 'as-is'))?.words || ''

export function cloneMode(l: VoiceLine): 'design' | 'controllable' | 'ultimate' {
  if (!l.sample) return 'design'
  return l.transcript?.trim() && !deliveryWords(l) ? 'ultimate' : 'controllable'
}

/** Emojis with their joiners, skin tones and flags: VoxCPM2 voices them ("dawn resp."). Digits, # and * are not emojis here. */
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200d\ufe0f\u20e3\u{E0020}-\u{E007F}]+/gu

/** The line without its emojis and the gaps they leave. */
export const speakable = (text: string): string =>
  text.replace(EMOJI, '').replace(/[ \t]{2,}/g, ' ').replace(/ +([,.!?;:])/g, '$1').trim()

/** The text VoxCPM2 receives. */
export function spokenText(l: VoiceLine): string {
  const text = speakable(l.text)
  if (cloneMode(l) === 'ultimate') return text
  const lead = [cloneMode(l) === 'design' ? l.description?.trim() : '', deliveryWords(l)].filter(Boolean).join(', ')
  return lead ? `(${lead})${text}` : text
}

export function buildVoiceGraph(l: VoiceLine): ComfyUIPrompt {
  const mode = cloneMode(l)
  const speak: Record<string, unknown> = {
    model: ['a:load', 0],
    text: spokenText(l),
    seed: l.seed,
    cfg: l.cfg ?? 2.0,
    steps: l.steps ?? 10,
    prompt_text: mode === 'ultimate' ? l.transcript!.trim() : '',
  }
  const graph: ComfyUIPrompt = {
    'a:load': { class_type: 'RaccoonVoxCPMLoader', inputs: { model_dir: 'VoxCPM2' } },
    'a:speak': { class_type: 'RaccoonVoxCPMSpeak', inputs: speak },
    'a:save': { class_type: 'SaveAudio', inputs: { audio: ['a:speak', 0], filename_prefix: l.prefix } },
  }
  if (mode !== 'design') {
    graph['a:ref'] = { class_type: 'LoadAudio', inputs: { audio: l.sample } }
    speak.reference = ['a:ref', 0]
  }
  return graph
}

/** Same date-folder convention as every other save prefix (ComfyUI fills the tokens at save time). */
export function audioPrefix(voiceName: string): string {
  const slug = voiceName.trim().replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'voice'
  return `audio/GenerateAudio/%year%-%month%-%day%/%hour%%minute%%second%-${slug}`
}

const GERMAN = new Set([
  'ich', 'nicht', 'und', 'der', 'die', 'das', 'ist', 'wir', 'du', 'gleich', 'zu', 'verstanden',
  'ja', 'nein', 'mit', 'ein', 'eine', 'auf', 'sie', 'es', 'bin', 'bist', 'hast', 'habe', 'mich', 'dich', 'noch',
])
const ENGLISH = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'i', 'you', 'we', 'it', 'to', 'of', 'and', 'at', 'in', 'on', 'not',
  'again', 'this', 'that', 'my', 'your', 'me', 'be', 'have', 'do',
])

/**
 * Auto language for `<d>[Language] …</d>`. A word with ä/ö/ü/ß counts as German, so "Okay, hör zu" (one
 * umlaut, no other German word) is German while "Jürgen is late again" (a German name in English) is not.
 * Anything else (French, Spanish, …) is English on purpose: H3's line role takes only [English] or [German]
 * (`H3AudioRole`, `h3_brain._audio_roles` drops any other, and the exact line with it), and [English] is H3's own
 * default for a line in an unspecified language (the writer doctrine). The audio is copied as it is either way.
 * ponytail: two languages, a word count; Advanced's select overrides when it guesses wrong.
 */
export function guessLanguage(text: string): Language {
  let de = 0
  let en = 0
  for (const w of text.toLowerCase().match(/[\p{L}']+/gu) ?? []) {
    if (GERMAN.has(w) || /[äöüß]/.test(w)) de++
    else if (ENGLISH.has(w)) en++
  }
  return de > en ? 'German' : 'English'
}

/** A take far longer than its words could take (bound: 2.5× of words / 2.8 per second, at least 4 s). */
export function looksRunaway(seconds: number, text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean).length
  return seconds > Math.max(4, 2.5 * (words / 2.8))
}
