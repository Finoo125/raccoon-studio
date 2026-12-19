'use client'

import { useEffect } from 'react'
import AudioPanel from './AudioPanel'
import TakesList from './TakesList'
import VoicesRail from './VoicesRail'
import { newVoiceWith, useAudioForm, useVoices } from '@/lib/audio/audio-form'

/**
 * Generate Audio (spec 2026-11-30-generate-audio-design): the form on the left, the takes in the middle,
 * the saved voices on the right.
 */
export default function AudioStudio() {
  useEffect(() => {
    useAudioForm.getState().restore()
    void useVoices.getState().load()
    const with_ = newVoiceWith(window.location.search)
    if (with_) useVoices.setState({ newOpen: true, newWith: with_ })
  }, [])
  return (
    <div className="flex h-full flex-1 overflow-hidden">
      <aside className="w-[37.5rem] shrink-0 overflow-y-auto border-r border-border bg-card px-5 pt-5">
        <AudioPanel />
      </aside>
      <section aria-label="Takes" className="min-w-0 flex-1 overflow-hidden">
        <TakesList />
      </section>
      <VoicesRail />
    </div>
  )
}
