/**
 * Where the one-line view's line sits up and down (eeron-omat-taskit#345). The line
 * never scrolls vertically, so at every size it is placed by these rules:
 *
 * - It fits: the spare room goes 40 % above and 60 % below it, so the lowest notes and
 *   lyrics stay clear of the dock.
 * - It does not fit: your own staff, with the lyrics under it (`span`), is centred.
 * - Your staff with its lyrics is taller than the box (a big size): its top goes to the
 *   top, so its notes stay seen and only its lowest lyrics may be cut.
 *
 * Returns how far the line is moved up, in pixels (negative moves it down).
 */
export function lineOffset(
  boxHeight: number,
  scoreHeight: number,
  span: { top: number; bottom: number } | null,
): number {
  const room = scoreHeight - boxHeight;
  if (room <= 0) return room * 0.4;
  if (!span) return 0;
  const wanted = span.bottom - span.top > boxHeight ? span.top : (span.top + span.bottom) / 2 - boxHeight / 2;
  return Math.min(room, Math.max(0, wanted));
}

/**
 * Each staff's span reaching down to the next staff's top (the lowest one to `bottom`),
 * so the lyrics under a staff count as part of it.
 */
export function withLyrics<K>(
  spans: Map<K, { top: number; bottom: number }>,
  bottom: number,
): Map<K, { top: number; bottom: number }> {
  const order = [...spans.entries()].sort((a, b) => a[1].top - b[1].top);
  return new Map(order.map(([key, span], i) => {
    const next = order[i + 1]?.[1].top ?? bottom;
    return [key, { top: span.top, bottom: Math.max(span.bottom, next) }];
  }));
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
