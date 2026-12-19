/**
 * Edit Video's player time, for panels that need "the frame the user is on" (Swap face's Find faces). The canvas owns
 * the player and registers a reader while it is mounted; null = no player (none mounted, or the clip cannot play).
 */
let clock: (() => number | null) | null = null

export function setPlayerClock(read: (() => number | null) | null): void {
  clock = read
}

export function playerTime(): number | null {
  return clock?.() ?? null
}
