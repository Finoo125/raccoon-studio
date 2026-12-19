import { redirect } from 'next/navigation'

/** Movie Maker grew into Video Editing; an old project link opens the same project there. */
export default async function MovieProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/video-editing/${encodeURIComponent(id)}`)
}
