import { describe, expect, it } from 'vitest'
import {
  audioPrefix, buildVoiceGraph, cloneMode, DELIVERIES, guessLanguage, looksRunaway, spokenText, type VoiceLine,
} from './voxcpm'

const line = (o: Partial<VoiceLine> = {}): VoiceLine => ({
  text: 'The train leaves at seven.', seed: 7, prefix: audioPrefix('Mara'), ...o,
})
const nodes = (l: VoiceLine) => Object.values(buildVoiceGraph(l))
const ofClass = (l: VoiceLine, c: string) => nodes(l).filter((n) => n.class_type === c)

describe('cloneMode', () => {
  it('is ultimate only for a sample with a transcript, delivered as is', () => {
    expect(cloneMode(line({ sample: 'voices/a.wav', transcript: 'Hi.', delivery: 'as-is' }))).toBe('ultimate')
    expect(cloneMode(line({ sample: 'voices/a.wav', transcript: 'Hi.' }))).toBe('ultimate')
  })
  it('turns controllable for any delivery, or a sample with no transcript', () => {
    expect(cloneMode(line({ sample: 'voices/a.wav', transcript: 'Hi.', delivery: 'whisper' }))).toBe('controllable')
    expect(cloneMode(line({ sample: 'voices/a.wav', transcript: 'Hi.', deliveryWords: 'slowly, tired' }))).toBe('controllable')
    expect(cloneMode(line({ sample: 'voices/a.wav' }))).toBe('controllable')
    expect(cloneMode(line({ sample: 'voices/a.wav', transcript: '  ' }))).toBe('controllable')
  })
  it('is design without a sample', () => {
    expect(cloneMode(line({ description: 'An old man' }))).toBe('design')
    expect(cloneMode(line())).toBe('design')
  })
})

describe('spokenText', () => {
  it('never puts brackets into an ultimate clone (they are read aloud)', () => {
    expect(spokenText(line({ sample: 'voices/a.wav', transcript: 'Hi.' }))).not.toContain('(')
  })
  it('puts the delivery words in front', () => {
    expect(spokenText(line({ sample: 'voices/a.wav', delivery: 'whisper' })))
      .toBe('(whispering softly, breathy, intimate)The train leaves at seven.')
  })
  it('lets free delivery words win over the button', () => {
    expect(spokenText(line({ sample: 'voices/a.wav', delivery: 'whisper', deliveryWords: 'slowly, tired' })))
      .toBe('(slowly, tired)The train leaves at seven.')
  })
  it('designs a voice from its description, with the delivery after it', () => {
    expect(spokenText(line({ description: 'An old man' }))).toBe('(An old man)The train leaves at seven.')
    expect(spokenText(line({ description: 'An old man', delivery: 'happy' })))
      .toBe('(An old man, happy, excited, bright and fast)The train leaves at seven.')
    expect(spokenText(line())).toBe('The train leaves at seven.')
  })
  it('leaves emojis out: the model voices them (B-35)', () => {
    expect(spokenText(line({ text: 'Ahoy! \u{1F3F4}\u200D\u2620\uFE0F We sail at dawn \u{1F305} \u{1F44D}\u{1F3FD}, ok? \u{1F1E9}\u{1F1EA}' })))
      .toBe('Ahoy! We sail at dawn, ok?')
    expect(spokenText(line({ text: 'At 7 #1 * Grüße\nZweite Zeile' }))).toBe('At 7 #1 * Grüße\nZweite Zeile')
  })
})

describe('buildVoiceGraph', () => {
  it('feeds the sample as reference and its transcript for an ultimate clone', () => {
    const l = line({ sample: 'voices/a.wav', transcript: 'Hello there.' })
    const [load] = ofClass(l, 'LoadAudio')
    const [speak] = ofClass(l, 'RaccoonVoxCPMSpeak')
    expect(load.inputs.audio).toBe('voices/a.wav')
    const loadId = Object.entries(buildVoiceGraph(l)).find(([, n]) => n.class_type === 'LoadAudio')![0]
    expect(speak.inputs.reference).toEqual([loadId, 0])
    expect(speak.inputs.prompt_text).toBe('Hello there.')
  })
  it('sends no transcript for a controllable clone', () => {
    const [speak] = ofClass(line({ sample: 'voices/a.wav', transcript: 'Hi.', delivery: 'angry' }), 'RaccoonVoxCPMSpeak')
    expect(speak.inputs.reference).toBeDefined()
    expect(speak.inputs.prompt_text).toBe('')
  })
  it('loads no audio for a designed voice', () => {
    expect(ofClass(line({ description: 'A young woman' }), 'LoadAudio')).toEqual([])
    expect(ofClass(line({ description: 'A young woman' }), 'RaccoonVoxCPMSpeak')[0].inputs.reference).toBeUndefined()
  })
  it('loads VoxCPM2, saves under audio/GenerateAudio, with the defaults', () => {
    const l = line()
    expect(ofClass(l, 'RaccoonVoxCPMLoader')[0].inputs.model_dir).toBe('VoxCPM2')
    expect(String(ofClass(l, 'SaveAudio')[0].inputs.filename_prefix)).toMatch(/^audio\/GenerateAudio\//)
    expect(ofClass(l, 'RaccoonVoxCPMSpeak')[0].inputs).toMatchObject({ seed: 7, cfg: 2.0, steps: 10 })
    expect(ofClass(line({ cfg: 3, steps: 20 }), 'RaccoonVoxCPMSpeak')[0].inputs).toMatchObject({ cfg: 3, steps: 20 })
  })
})

describe('audioPrefix', () => {
  it('dates the folder and names the file after the voice', () => {
    expect(audioPrefix('Mara Lee!')).toBe('audio/GenerateAudio/%year%-%month%-%day%/%hour%%minute%%second%-Mara_Lee')
    expect(audioPrefix('')).toMatch(/-voice$/)
  })
})

describe('DELIVERIES', () => {
  it('shows six in Simple, as is first', () => {
    expect(DELIVERIES.filter((d) => d.simple).map((d) => d.id))
      .toEqual(['as-is', 'happy', 'sad', 'angry', 'whisper', 'excited'])
    expect(DELIVERIES).toHaveLength(8)
  })
})

describe('guessLanguage', () => {
  it('hears German by umlauts or its small words', () => {
    expect(guessLanguage('Okay, hör zu.')).toBe('German')
    expect(guessLanguage('Verstanden, ich komme gleich.')).toBe('German')
  })
  it('keeps English, even with a German name in it', () => {
    expect(guessLanguage('The train leaves at seven.')).toBe('English')
    expect(guessLanguage('Jürgen is late again.')).toBe('English')
  })
  // H3's line role takes only English or German (any other drops the exact line); [English] is H3's own default.
  it('falls back to English for any other language', () => {
    expect(guessLanguage('Je t’attendais, viens plus près.')).toBe('English')
    expect(guessLanguage('¿Dónde está la estación?')).toBe('English')
  })
})

describe('looksRunaway', () => {
  const seventeen = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen'
  it('flags a take far longer than its words', () => {
    expect(looksRunaway(16, seventeen)).toBe(true)
    expect(looksRunaway(80, 'Then we talk.')).toBe(true)
  })
  it('passes a normal or slow take', () => {
    expect(looksRunaway(5.0, seventeen)).toBe(false)
    expect(looksRunaway(9.2, seventeen)).toBe(false)
  })
  it('gives a short line at least 4 s', () => {
    expect(looksRunaway(3.9, 'Hi.')).toBe(false)
    expect(looksRunaway(4.5, 'Hi.')).toBe(true)
  })
})
