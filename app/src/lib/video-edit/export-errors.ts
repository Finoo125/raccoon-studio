/** What a failed export tells the user: a plain sentence for what ffmpeg said, and ffmpeg's own last lines as detail. */
const KNOWN: [RegExp, string][] = [
  [/No space left on device/i, 'The disk is full. Free some space and export again.'],
  [/Permission denied|EACCES|EPERM/, 'Raccoon could not write the video file. Check that the output folder can be written to.'],
  [/Cannot allocate memory|out of memory/i, 'The export ran out of memory. Try a smaller size, or fewer clips graded with the colour mixer.'],
  [/moov atom not found|Invalid data found when processing input/i, 'A clip could not be read; its file may be damaged. Replace or remove it and export again.'],
]

export function exportErrorMessage(stderr: string): { message: string; detail: string } {
  const detail = stderr.trimEnd().split('\n').slice(-15).join('\n')
  const message = KNOWN.find(([re]) => re.test(stderr))?.[1] ?? 'The export stopped with an error.'
  return { message, detail }
}
