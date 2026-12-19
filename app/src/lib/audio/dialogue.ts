/** A clip prompt's spoken words: its `<d>…</d>` lines joined, `[Language]` tags dropped (a voice's transcript). */
export function dialogueLines(prompt: string | undefined): string {
  return [...(prompt ?? '').matchAll(/<d>([\s\S]*?)<\/d>/g)]
    .map((m) => m[1].replace(/^\s*\[[^\]]*\]\s*/, '').trim())
    .filter(Boolean)
    .join(' ')
}

/** A clip's pre-filled words, only while the kept stretch is the whole clip (`whole`, as first set); '' once narrowed. */
export function wordsForStretch(words: string, whole: [number, number], kept: [number, number]): string {
  return Math.abs(kept[0] - whole[0]) < 0.05 && Math.abs(kept[1] - whole[1]) < 0.05 ? words : ''
}
