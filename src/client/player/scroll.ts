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
 * The audio delay setting's timeline (#208): the place the music was `delayMs` ago, as
 * the headphones play it now. Each frame adds where the player is; reading looks back
 * along those places, so a start, a seek and a loop's wrap all reach the score the delay
 * after they reach the player, with the same smoothness. A seek the singer makes
 * (`jumpTo`) shows at once and waits there for the sound, rather than showing the old
 * place on: what is picked on screen is where the score goes.
 */
export class DelayLine {
  private samples: { at: number; t: number }[] = [];

  /** The player is at `t` at frame time `at` (ms). Keeps a second more than `keepMs`. */
  push(at: number, t: number, keepMs: number): void {
    this.samples.push({ at, t });
    const cutoff = at - keepMs - 1000;
    let drop = 0;
    while (drop < this.samples.length - 1 && this.samples[drop + 1]!.at <= cutoff) drop++;
    if (drop) this.samples.splice(0, drop);
  }

  /** Forget the way here: the score shows `t` from now on, until the music after it is heard. */
  jumpTo(at: number, t: number): void {
    this.samples = [{ at, t }];
  }

  /** Where the music was at `at` (ms): between two frames along the line, across a jump the near side. */
  read(at: number): number | null {
    const s = this.samples;
    if (!s.length) return null;
    if (at <= s[0]!.at) return s[0]!.t;
    let i = s.length - 1;
    while (i > 0 && s[i]!.at > at) i--;
    const a = s[i]!;
    const b = s[i + 1];
    if (!b) return a.t;
    const f = (at - a.at) / (b.at - a.at);
    // A step back, or one far bigger than the frame's own time: a seek or a wrap, not playing on.
    if (b.t < a.t || b.t - a.t > (b.at - a.at) / 1000 * 4 + 0.05) return a.t;
    return a.t + (b.t - a.t) * f;
  }
}

/** How long the score's clock runs on by itself after a singer's seek, with an audio delay (#208). */
export const SEEK_HOLD_MS = 300;
/** A first running frame this long after the one before (the screen was off): the player's report is fresh by then. */
const START_GAP_MS = 1000;

/** What the frame does with the singer's start (`StartAnchor.frame`). */
export type StartStep = { kind: "none" } | { kind: "wait"; t: number } | { kind: "start"; t: number } | { kind: "fresh" };

/**
 * The singer's last start, with an audio delay (#208): a seek, or play after a stop. The
 * singer arms it with the place they chose; the frame loop uses it up once the music is seen
 * really running, which a player may reach well after being asked (an audio context resuming,
 * a recording still buffering: `running` says only that play was asked for). Until the
 * player's clock moves, the score stands at the place chosen; when it moves, the hold
 * (`SmoothClock.hold`) starts there. One anchor at a time: a newer start replaces it.
 */
export class StartAnchor {
  private t: number | null = null;
  private baseline: number | null = null;
  private lastFrame = 0;

  arm(t: number, now: number): void {
    this.t = t;
    this.baseline = null;
    this.lastFrame = now;
  }

  clear(): void {
    this.t = null;
    this.baseline = null;
  }

  /** A frame while play is asked for. `report` is the player's own clock, `running` its word. */
  frame(report: number, running: boolean, now: number): StartStep {
    const gap = now - this.lastFrame;
    this.lastFrame = now;
    if (this.t === null || !running) return { kind: "none" };
    const t = this.t;
    if (this.baseline === null) {
      // No frame ran for a while (the screen was off): the music has long started, follow it.
      if (gap > START_GAP_MS) {
        this.clear();
        return { kind: "fresh" };
      }
      this.baseline = report;
      return { kind: "wait", t };
    }
    // A clock that has not moved since: still starting (buffering, or not reported yet).
    if (report === this.baseline) return { kind: "wait", t };
    this.clear();
    return { kind: "start", t };
  }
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
  private holdUntil = 0;
  /** Set by `release`: the next report is taken as it is, not eased toward. */
  private snap = false;

  /**
   * The singer moved the music to `t` (with an audio delay, #208): run on from `t` by
   * itself for `SEEK_HOLD_MS`, whatever the player reports. A player may report its old
   * place for a moment after a seek (midi.ts), and an old place can lie close to the new
   * one, so no report proves the seek done. A newer seek starts a new hold.
   */
  hold(t: number, now: number): void {
    this.base = t;
    this.at = now;
    this.holdUntil = now + SEEK_HOLD_MS;
  }

  /** The music jumped by itself (a loop's wrap), or `force`: follow the player's report again at once. */
  release(force = false): void {
    if (!this.holdUntil && !force) return;
    this.holdUntil = 0;
    this.seen = -1;
    this.snap = true;
  }

  read(audioTime: number, playing: boolean, rate: number, now: number): number {
    if (!playing) {
      this.holdUntil = 0;
      this.snap = false;
      this.base = audioTime;
      this.at = now;
      this.seen = audioTime;
      return audioTime;
    }
    if (this.holdUntil) {
      if (now < this.holdUntil) return this.base + (Math.max(0, now - this.at) / 1000) * rate;
      // The hold is over: the player's report now, old or not, is taken as new.
      this.holdUntil = 0;
      this.seen = -1;
    }
    const estimate = this.base + ((now - this.at) / 1000) * rate;
    if (audioTime !== this.seen) {
      this.seen = audioTime;
      const error = audioTime - estimate;
      this.base = this.snap || Math.abs(error) > 0.25 ? audioTime : estimate + error * 0.15;
      this.snap = false;
      this.at = now;
      return this.base;
    }
    return estimate;
  }
}
