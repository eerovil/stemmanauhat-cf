/**
 * Moving between two timelines of one score (eerovil/eeron-omat-taskit#344): the piano's (song
 * seconds) and a concert recording's (recording seconds, verses as repeated passes). A place is
 * carried over as its bar, its beat and which time round the bar is playing, so a switch lands on
 * the same note, not the same second.
 */
import type { Loop } from "./loop";
import { positionAt, startsPass, timeOf, type Pass, type Timing } from "./timing";

/**
 * The play-through in `to` that is the same bar's same round. A round `to` does not have (a
 * recording's second verse, carried to the piano that plays it once) counts round again from
 * the first: with two rounds a verse, round 3 is round 1 and round 4 is round 2. The design's
 * first-pass fallback would put a verse's second time through a repeat on the first: this way
 * verse 2's second time lands on the piano's second time, the same note in the music.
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

function passStart(points: Timing["points"], pass: Pass) {
  let i = -1;
  for (let k = 0; k < points.length; k++) {
    if (points[k]![0] === pass.start && points[k]![1] === pass.measure && startsPass(points, k)) i = k;
  }
  return i;
}

/** A score hint needs actual coverage on both sides. Seeking may clamp
 * a missing beat to a bar end, which could give us the next bar's note. */
export function hintTime(from: Timing, passes: Pass[], to: Timing, targets: Pass[], time: number): number | null {
  if (!(time >= 0 && time < from.duration)) return null;
  if (from === to) return time;
  let index = passes.length - 1;
  while (index >= 0 && passes[index]!.start > time) index--;
  const target = samePass(passes, index, targets);
  if (target === null) return null;
  const beat = interpolatePass(from, passes[index]!, time, 0);
  if (beat === null) return null;
  const result = interpolatePass(to, targets[target]!, beat, 2);
  return result !== null && result >= 0 && result < to.duration ? result : null;
}

function interpolatePass({ points }: Timing, pass: Pass, value: number, axis: 0 | 2): number | null {
  const start = passStart(points, pass);
  if (start < 0) return null;
  const other = axis === 0 ? 2 : 0;
  let result: number | null = null;
  for (let i = start + 1; i < points.length && !startsPass(points, i); i++) {
    const a = points[i - 1]!, b = points[i]!;
    if (!(a[0] < b[0] && a[2] < b[2]) || !a.every(Number.isFinite) || !b.every(Number.isFinite)) continue;
    if (value >= a[axis] && value < b[axis]) {
      if (result !== null) return null;
      result = a[other] + (b[other] - a[other]) * (value - a[axis]) / (b[axis] - a[axis]);
    }
  }
  return result;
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
  const pass = toPasses[target]!;
  return Math.max(0, Math.min(to.duration, timeInPass(to, pass, beat) ?? pass.start));
}

/**
 * The second `beat` plays at within this one play-through. Only its own points count: a late
 * beat must not land in the bar's other play-through that happens to be nearer in time.
 */
function timeInPass(timing: Timing, pass: Pass, beat: number): number | null {
  const { points } = timing;
  const i = passStart(points, pass);
  if (i < 0) return null;
  let j = i;
  while (j + 1 < points.length && points[j + 1]![1] === pass.measure && !startsPass(points, j + 1)) j++;
  return timeOf({ ...timing, points: points.slice(i, j + 1) }, pass.measure, beat, pass.start);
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
