/**
 * Moving between two timelines of one score (eerovil/eeron-omat-taskit#344): the piano's (song
 * seconds) and a concert recording's (recording seconds, verses as repeated passes). A place is
 * carried over as its bar, its beat and which time round the bar is playing, so a switch lands on
 * the same note, not the same second.
 */
import type { Loop } from "./loop";
import { positionAt, timeOf, type Pass, type Timing } from "./timing";

/**
 * The play-through in `to` that is the same bar's same round. A round `to` does not have (a
 * recording's second verse, carried to the piano that plays it once) counts round again from
 * the first: with two rounds a verse, round 3 is round 1.
 */
export function samePass(from: Pass[], index: number, to: Pass[]): number | null {
  const p = from[index];
  if (!p) return null;
  const rounds = to.flatMap((q, i) => (q.measure === p.measure ? [i] : []));
  if (!rounds.length) return null;
  return rounds[(p.round - 1) % rounds.length]!;
}

/** Which play-through is playing at `t` (−1 before the first). */
function passIndexAt(passes: Pass[], t: number): number {
  let found = -1;
  for (let i = 0; i < passes.length && passes[i]!.start <= t + 1e-6; i++) found = i;
  return found;
}

/** The second in `to` that plays the same note as second `t` in `from`. */
export function mapTime(from: Timing, fromPasses: Pass[], to: Timing, toPasses: Pass[], t: number): number {
  const first = from.points[0]?.[0] ?? 0;
  // Before the music (a recording's lead-in, or the very start): the other's start.
  if (t <= first + 1e-6) return 0;
  const index = passIndexAt(fromPasses, t);
  const target = samePass(fromPasses, index, toPasses);
  if (target === null) return 0;
  const { beat } = positionAt(from, t);
  const near = toPasses[target]!.start;
  const mapped = timeOf(to, toPasses[target]!.measure, beat, near);
  return Math.max(0, Math.min(to.duration, mapped ?? near));
}

/**
 * A practice loop carried to the other timeline, each end to the same bar and round. null when
 * it does not fit there in order (a loop over a recording's second verse may end before it
 * starts on the piano, which plays the verse once): the loop is then cleared and the singer told.
 */
export function mapLoop(loop: Loop, from: Pass[], to: Pass[]): Loop | null {
  const start = samePass(from, loop.from, to);
  const end = samePass(from, loop.to, to);
  if (start === null || end === null || start > end) return null;
  return { from: start, to: end };
}
