/**
 * The practice loop (eerovil/stemmanauhat-cf#147): the player keeps repeating a
 * section of whole bars. A loop is two play-throughs of bars (player/timing.ts
 * `passesOf`), first and last, both included; a bar a repeat plays twice is two
 * steps, so a loop can hold the first time through a repeat and not the second.
 */
import type { Pass } from "./timing";

export interface Loop {
  from: number;
  to: number;
}

/** How many bars a loop turned on for the first time holds. */
export const FIRST_LOOP_BARS = 4;
/** The loop jumps back this long before its end: the page's clock is read once a frame (up to ~17 ms late). */
export const LOOP_EARLY = 0.03;

/** Which play-through is playing at `t`. */
export function passAt(passes: Pass[], t: number): number {
  let found = 0;
  for (let i = 0; i < passes.length && passes[i]!.start <= t + 1e-6; i++) found = i;
  return found;
}

/** The loop's start and end in song seconds: its last bar ends where the next one starts, or at the song's end. */
export function spanOf(passes: Pass[], loop: Loop, duration: number): [number, number] {
  return [passes[loop.from]?.start ?? 0, passes[loop.to + 1]?.start ?? duration];
}

/** A loop starting at the bar playing now, FIRST_LOOP_BARS long (shorter at the song's end). */
export function loopFrom(passes: Pass[], t: number): Loop {
  const from = passAt(passes, t);
  return { from, to: Math.min(passes.length - 1, from + FIRST_LOOP_BARS - 1) };
}

/** A remembered loop, if it still fits the song (a republished song may have fewer bars). */
export function validLoop(value: unknown, passes: Pass[]): Loop | null {
  const v = value as Partial<Loop> | null;
  if (!v || !Number.isInteger(v.from) || !Number.isInteger(v.to)) return null;
  const { from, to } = v as Loop;
  return from >= 0 && from <= to && to < passes.length ? { from, to } : null;
}

/** Moves one end of the loop by `delta` bars; the other end moves too when they would cross. */
export function moveEnd(loop: Loop, which: "from" | "to", delta: number, count: number): Loop {
  const value = Math.min(count - 1, Math.max(0, loop[which] + delta));
  if (which === "from") return { from: value, to: Math.max(value, loop.to) };
  return { from: Math.min(value, loop.from), to: value };
}

/** Whether the music, going from `before` to `now`, has reached the loop's end and should start it over. */
export function reachedEnd(before: number, now: number, end: number): boolean {
  return before < end - LOOP_EARLY && now >= end - LOOP_EARLY;
}

/** The longest a loop check waits: a seek or a tempo change is noticed at least this often. */
export const LOOP_CHECK_MAX = 0.5;

/**
 * Wakes the page `seconds` from now even with the screen off (#148): the page then
 * draws no frames, and a hidden page's timers may wait a second or more, but a
 * silent sound scheduled on the audio clock ends on time while music plays. A plain
 * timer runs beside it for a player without an audio clock (and in case the clock
 * is suspended); whichever comes first calls `wake`, once. Returns a cancel.
 */
export function wakeAfter(seconds: number, context: AudioContext | null, wake: () => void): () => void {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    cancel();
    wake();
  };
  const timer = setTimeout(once, seconds * 1000);
  let source: ConstantSourceNode | null = null;
  let silent: GainNode | null = null;
  if (context && context.state === "running") {
    try {
      source = context.createConstantSource();
      silent = context.createGain();
      silent.gain.value = 0;
      source.connect(silent).connect(context.destination);
      source.onended = once;
      source.start();
      source.stop(context.currentTime + seconds);
    } catch { source = null; silent?.disconnect(); }
  }
  function cancel() {
    clearTimeout(timer);
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* already stopped */ }
      source.disconnect();
      silent?.disconnect();
    }
  }
  return () => { done = true; cancel(); };
}

/** How long to wait before the next loop check: until just before the end, at the tempo, and never long. */
export function checkWait(now: number, end: number, rate: number): number {
  return Math.min(LOOP_CHECK_MAX, Math.max(0.005, (end - LOOP_EARLY - now) / rate));
}
