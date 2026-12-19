import type { ExportJob } from '@/lib/movies/export-job'

export type ExportAnswer = { job?: ExportJob; modifiedAt?: string; error?: string }

/**
 * The export route's answer, never throwing (long-film round): a body that is not JSON (a 413 from the request size
 * limit, a proxy's error page) becomes a plain message.
 */
export async function answerOf(res: Response): Promise<ExportAnswer> {
  const data = (await res.json().catch(() => null)) as ExportAnswer | null
  if (data) return data
  return { error: res.status === 413 ? 'The export request was too large (titles). Shorten or remove some titles.' : `Raccoon answered ${res.status}` }
}
