import { redirect } from 'next/navigation'

/** Movie Maker grew into Video Editing; old links land there. */
export default function MoviePage() {
  redirect('/video-editing')
}
