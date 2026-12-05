/**
 * The one-line view's scroll, made the way song-app makes the videos'
 * (scrollvideo/timing.py `smooth_scroll`): follow the notes, then average the
 * position over SMOOTH_SECONDS so the speed does not lurch with how tightly each
 * bar happens to be engraved. A jump bigger than JUMP_FRACTION of the screen is a
 * repeat or D.C., and the average never reaches across one.
 */
export const SMOOTH_SECONDS = 2;
export const JUMP_FRACTION = 0.25;
const STEP = 0.05;

export interface ScrollCurve {
  step: number;
  xs: number[];
  /**
   * How far the notes have moved by each sample, in play order: the forward steps
   * added up, each jump (a repeat, a D.C., a skipped first ending) counted as none.
   * A drag measures along this, so it carries on through a repeat (#157).
   */
  along?: number[];
}

/** `xAt` gives the note position at a time; `jump` is in the same pixels. */
export function buildCurve(duration: number, xAt: (seconds: number) => number, jump: number): ScrollCurve {
  const count = Math.max(2, Math.ceil(duration / STEP) + 1);
  const raw = Array.from({ length: count }, (_, i) => xAt(i * STEP));
  const half = Math.round(SMOOTH_SECONDS / 2 / STEP);
  // Segments between jumps, each smoothed on its own with a running sum.
  const xs: number[] = new Array(count);
  const cut = new Array<boolean>(count).fill(false);
  let start = 0;
  for (let i = 1; i <= count; i++) {
    if (i < count && Math.abs(raw[i]! - raw[i - 1]!) <= jump) continue;
    if (i < count) cut[i] = true;
    const prefix = [0];
    for (let j = start; j < i; j++) prefix.push(prefix[prefix.length - 1]! + raw[j]!);
    for (let j = start; j < i; j++) {
      const lo = Math.max(start, j - half);
      const hi = Math.min(i - 1, j + half);
      xs[j] = (prefix[hi - start + 1]! - prefix[lo - start]!) / (hi - lo + 1);
    }
    start = i;
  }
  return { step: STEP, xs, along: alongOf(xs, (i) => cut[i]!) };
}

/** Forward steps added up, a cut counted as none; never going back, so it can be searched. */
function alongOf(xs: number[], isCut: (i: number) => boolean): number[] {
  const along = [0];
  for (let i = 1; i < xs.length; i++) along.push(along[i - 1]! + (isCut(i) ? 0 : Math.max(0, xs[i]! - xs[i - 1]!)));
  return along;
}

export function curveAt(curve: ScrollCurve, seconds: number): number {
  const { xs, step } = curve;
  const f = Math.max(0, seconds / step);
  const i = Math.min(xs.length - 1, Math.floor(f));
  const next = xs[i + 1];
  if (next === undefined) return xs[i]!;
  const x = xs[i]!;
  // Across a jump the view lands on the far side rather than sliding through.
  return x + (next - x) * (f - i);
}

/**
 * Where a drag or swipe of `distance` pixels from `from` seconds lands: forward
 * for a positive distance, back for a negative one. It follows the music in play
 * order, so a drag goes on through a repeat sign into the next pass, and the view
 * jumps back with it as it does when the music plays there (#157).
 */
export function timeAfter(curve: ScrollCurve, from: number, distance: number): number {
  // No distance leaves it where it was, also inside a stretch where the notes stand still.
  if (distance === 0) return from;
  const { xs, step } = curve;
  const along = curve.along ?? alongOf(xs, (i) => xs[i]! < xs[i - 1]!);
  const last = along.length - 1;
  const f = Math.min(last, Math.max(0, from / step));
  const i0 = Math.min(last, Math.floor(f));
  const here = i0 < last ? along[i0]! + (along[i0 + 1]! - along[i0]!) * (f - i0) : along[last]!;
  const goal = here + distance;
  if (goal <= along[0]!) return 0;
  if (goal >= along[last]!) {
    // Past the last movement: the end.
    return last * step;
  }
  // The first sample at or past the goal; a stretch with no movement (a held cut) is skipped.
  let lo = 0;
  let hi = last;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (along[mid]! < goal) lo = mid + 1;
    else hi = mid;
  }
  const a = along[lo - 1]!;
  const b = along[lo]!;
  return (lo - 1 + (b > a ? (goal - a) / (b - a) : 1)) * step;
}

/**
 * A clock that moves every frame. Browsers update an audio element's time in
 * coarse steps (a few times a second on some), which makes a scroll read from it
 * stutter. This runs on the frame clock and is pulled gently toward the audio,
 * snapping only after a seek.
 */
export class SmoothClock {
  private base = 0;
  private at = 0;
  private seen = -1;

  read(audioTime: number, playing: boolean, rate: number, now: number): number {
    if (!playing) {
      this.base = audioTime;
      this.at = now;
      this.seen = audioTime;
      return audioTime;
    }
    const estimate = this.base + ((now - this.at) / 1000) * rate;
    if (audioTime !== this.seen) {
      this.seen = audioTime;
      const error = audioTime - estimate;
      this.base = Math.abs(error) > 0.25 ? audioTime : estimate + error * 0.15;
      this.at = now;
      return this.base;
    }
    return estimate;
  }
}
