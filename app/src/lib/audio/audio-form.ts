'use client'

import { create } from 'zustand'
import type { DeliveryId, Language } from './voxcpm'
import type { Voice } from './voices'
import { embedKey } from '@/lib/embed'

/** Generate Audio's form, saved per browser (one of `SAVED_FORM_KEYS`); Film Studio's frame keeps its own (`embedKey`). */
export const AUDIO_FORM_KEY = 'raccoon-studio:generate-audio-form'

export interface AudioForm {
  voiceId?: string
  text: string
  language: 'auto' | Language
  delivery: DeliveryId
  deliveryWords: string
  cfg: number
  steps: number
  /** Advanced's Takes, 1–4 (Simple always makes 3). */
  takes: number
  /** Advanced's fixed seed; absent = random. */
  seed?: number
  /** The kept take: its job id. */
  keptJob?: string
}

export const AUDIO_FORM_DEFAULTS: AudioForm = {
  text: '', language: 'auto', delivery: 'as-is', deliveryWords: '', cfg: 2.0, steps: 10, takes: 3,
}

interface FormStore extends AudioForm {
  set(patch: Partial<AudioForm>): void
  /** Reads the saved form once (client only; the server render has no storage). */
  restore(): void
}

const save = (f: AudioForm) => {
  try {
    localStorage.setItem(embedKey(AUDIO_FORM_KEY), JSON.stringify(f))
  } catch { /* storage full or off */ }
}

const formOf = (s: FormStore): AudioForm =>
  Object.fromEntries(Object.entries(s).filter(([, v]) => typeof v !== 'function')) as unknown as AudioForm

export const useAudioForm = create<FormStore>((set, get) => ({
  ...AUDIO_FORM_DEFAULTS,
  set(patch) {
    set(patch)
    save(formOf(get()))
  },
  restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(embedKey(AUDIO_FORM_KEY)) ?? 'null') as Partial<AudioForm> | null
      if (saved) set({ ...AUDIO_FORM_DEFAULTS, ...saved })
    } catch { /* unreadable: defaults */ }
  },
}))

/** What Film Studio's link fills Describe it with (`?voice=new&name=…&description=…&line=…`, its voices round). */
export interface NewVoiceWith { name?: string; description?: string; line?: string }

/**
 * `?voice=new` opens New voice on Describe it, filled in from the link (Film Studio's helper suggests a voice); the
 * patron still makes, picks and saves it. Each field at most 2000 characters; null without `voice=new`.
 */
export function newVoiceWith(search: string): NewVoiceWith | null {
  const q = new URLSearchParams(search)
  if (q.get('voice') !== 'new') return null
  const f = (k: string) => { const v = q.get(k)?.trim().slice(0, 2000); return v ? { [k]: v } : {} }
  return { ...f('name'), ...f('description'), ...f('line') }
}

/** The saved voices (right rail, the voice card), loaded from `/api/voices`; `newOpen` = the New voice dialog. */
export const useVoices = create<{ voices: Voice[] | null; newOpen: boolean; newWith: NewVoiceWith | null; stamp: number; load(): Promise<void> }>((set) => ({
  voices: null,
  newOpen: false,
  newWith: null,
  /** When the list was last read: portraits reload with it (a new portrait keeps its URL). */
  stamp: 0,
  async load() {
    try {
      const res = await fetch('/api/voices')
      if (res.ok) set({ voices: (await res.json()) as Voice[], stamp: Date.now() })
    } catch { /* offline: keep what we have */ }
  },
}))
