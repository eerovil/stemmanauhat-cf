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
   * Where the view jumps (a repeat, a D.C., a skipped first ending): `cuts[i]` is a
   * jump between samples i - 1 and i. A drag never lands inside one (#157).
   */
  cuts?: boolean[];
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
  return { step: STEP, xs, cuts: cut };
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
 * for a positive distance, back for a negative one. It follows the picture: the
 * line moves by the distance, and the music goes to the next moment (or, going
 * back, the last one) that shows that place. So a drag forward over a repeat sign
 * lands on the bars after the sign, as they are played after the repeat, not in
 * the repeated bars; a short drag stays in the pass being played (#157).
 */
export function timeAfter(curve: ScrollCurve, from: number, distance: number): number {
  // No distance leaves it where it was, also inside a stretch where the notes stand still.
  if (distance === 0) return from;
  const { xs, step } = curve;
  const last = xs.length - 1;
  const isCut = (i: number) => (curve.cuts ? curve.cuts[i] === true : xs[i]! < xs[i - 1]!);
  const start = Math.min(last - 1, Math.max(0, Math.floor(from / step)));
  // Within the sample just before a jump the music is still on the near side of it.
  const x = (isCut(start + 1) ? xs[start]! : curveAt(curve, from)) + distance;
  const spans = (k: number) => x >= Math.min(xs[k]!, xs[k + 1]!) && x <= Math.max(xs[k]!, xs[k + 1]!);
  /** The time in sample interval k (k to k + 1) that shows x, or null when it does not. */
  const within = (k: number): number | null => {
    if (isCut(k + 1) || !spans(k)) return null;
    const a = xs[k]!;
    const b = xs[k + 1]!;
    return (k + (b !== a ? (x - a) / (b - a) : distance > 0 ? 0 : 1)) * step;
  };
  // When no moment shows x (bars the music skips there, such as a first ending on the
  // second time round), the drag lands on the far side of the first jump over x, not at
  // the song's end or start.
  let over: number | null = null;
  if (distance > 0) {
    for (let k = start; k < last; k++) {
      const t = within(k);
      if (t !== null && t >= from) return t;
      if (over === null && isCut(k + 1) && spans(k)) over = (k + 1) * step;
    }
    return over ?? last * step;
  }
  for (let k = start; k >= 0; k--) {
    const t = within(k);
    if (t !== null && t <= from) return t;
    if (over === null && isCut(k + 1) && spans(k)) over = k * step;
  }
  return over ?? 0;
}

/**
 * The music the score shows at a frame (#208): the player's clock, less how late the
 * frame is drawn and how late the device's sound is heard (`delayMs`, the audio delay
 * setting). Only while playing: a stopped score stands where the sound starts again.
 * Never before `from`, where this play (or the last seek in it) started: until the
 * delay has passed nothing is heard yet, so the score waits there rather than
 * stepping back.
 */
export function heardTime(audioTime: number, running: boolean, rate: number, lateMs: number, delayMs: number,
  from = 0): number {
  if (!running) return audioTime;
  return Math.max(0, from, audioTime - ((lateMs + delayMs) / 1000) * rate);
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
