import { redirect } from 'next/navigation'
import ImageStudio from '@/components/generation/ImageStudio'
import { wrongPageLink } from '@/lib/workflows/generate-link'

/** A link naming a preset of the other picture page goes there before anything renders (old Qwen Edit links). */
export default async function GeneratePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(await searchParams)) {
    const first = Array.isArray(v) ? v[0] : v
    if (first !== undefined) q.set(k, first)
  }
  const to = wrongPageLink('image', q)
  if (to) redirect(to)
  return <ImageStudio page="image" />
}
