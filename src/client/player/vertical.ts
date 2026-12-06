/**
 * Where the one-line view's line sits up and down (pixels the score is moved up; below 0 moves it
 * down). Pure, so it can be tested without a browser.
 */

/**
 * The line never scrolls up and down. When it fits, the spare room goes 40 % above and 60 % below
 * it, so the lowest notes and lyrics stay clear of the dock; else it is centred on your staff.
 */
export function lineOffset(boxHeight: number, scoreHeight: number, span: { top: number; bottom: number } | null): number {
  const room = scoreHeight - boxHeight;
  if (room <= 0) return room * 0.4;
  if (!span) return 0;
  return Math.min(room, Math.max(0, (span.top + span.bottom) / 2 - boxHeight / 2));
}

/**
 * While the dock is hidden (playing on a phone held sideways, eeron-omat-taskit#346) the box is
 * taller. The line keeps the place it had with the dock, so nothing jumps and the new room shows
 * more staves below; only when that would leave white below the score's end does it slide down,
 * showing more staves above.
 */
export function hiddenDockOffset(shownOffset: number, boxHeight: number, scoreHeight: number): number {
  return Math.min(shownOffset, Math.max(0, scoreHeight - boxHeight));
}
