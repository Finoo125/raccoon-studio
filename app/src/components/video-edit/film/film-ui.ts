import { createContext, useContext } from 'react'
import type { MovieAsset } from '@/types/movie'
import { postToFilm, type FilmEditorMessage } from '@/lib/video-edit/film-messages'

/** Leave for Film Studio once the cut is saved (FilmLayout provides it; see leaveToFilm). */
export const LeaveContext = createContext<(m: FilmEditorMessage) => void>(postToFilm)
export const useLeave = () => useContext(LeaveContext)

/** Film Studio's chapter colours (its story map's GROUP_COLORS): band fill, band edge, text. */
export const CHAPTER_COLORS: Record<string, [string, string, string]> = {
  blue: ['rgba(70,110,190,.22)', 'rgba(70,110,190,.6)', '#d6e2ff'],
  purple: ['rgba(150,80,180,.22)', 'rgba(150,80,180,.6)', '#f0dcff'],
  green: ['rgba(70,150,90,.22)', 'rgba(70,150,90,.6)', '#d8f5df'],
  red: ['rgba(190,70,70,.22)', 'rgba(190,70,70,.6)', '#ffdcdc'],
  yellow: ['rgba(190,160,60,.22)', 'rgba(190,160,60,.6)', '#fff2c8'],
  grey: ['rgba(120,130,145,.22)', 'rgba(120,130,145,.6)', '#e2e8ef'],
}
export const chapterColor = (c?: string) => CHAPTER_COLORS[c ?? 'grey'] ?? CHAPTER_COLORS.grey

/** "1:04.5" */
export function clock(sec: number): string {
  const s = Math.max(0, sec)
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`
}

/** "take 2 of 3"; '' for a clip that is no shot. */
export const takeOf = (a: MovieAsset | undefined) => (a?.shot ? `take ${a.shot.take} of ${a.shot.takes}` : '')
