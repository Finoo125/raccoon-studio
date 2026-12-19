'use client'

import { useSyncExternalStore } from 'react'

/**
 * Media Editing's two ways to work (owner 2026-12-02): Quick edit (open one picture or video and go) or Projects (kept,
 * reopened later). `start`: which one an editor's start page shows, remembered per editor. `open`: what the open video
 * editor is (a quick edit or a project), so the bar can show it; the photo editor's comes from its own store.
 */
export type StartMode = 'quick' | 'projects'
export type MediaEditor = 'photo' | 'video'

const key = (e: MediaEditor) => `raccoon-studio:media-start:${e}`
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

const readStart = (e: MediaEditor): StartMode => {
  try { return localStorage.getItem(key(e)) === 'projects' ? 'projects' : 'quick' } catch { return 'quick' }
}

export function setStartMode(editor: MediaEditor, m: StartMode): void {
  try { localStorage.setItem(key(editor), m) } catch { /* unavailable: this visit only */ }
  notify()
}

export function useStartMode(editor: MediaEditor): StartMode {
  return useSyncExternalStore(subscribe, () => readStart(editor), () => 'quick' as const)
}

let openVideo: StartMode | null = null
/** The video editor says what it is while open (null when it closes). */
export function setOpenVideoMode(m: StartMode | null): void {
  openVideo = m
  notify()
}
export function useOpenVideoMode(): StartMode | null {
  return useSyncExternalStore(subscribe, () => openVideo, () => null)
}
