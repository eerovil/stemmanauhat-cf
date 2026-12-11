import { describe, expect, it } from "vitest";
import { buildCurve, curveAt, DelayLine, SmoothClock, timeAfter } from "../../src/client/player/scroll";

describe("scroll curve", () => {
  it("keeps a steady scroll steady", () => {
    const c = buildCurve(10, (t) => t * 100, 300);
    expect(curveAt(c, 5)).toBeCloseTo(500, 6);
  });
  it("evens out a speed that lurches from bar to bar", () => {
    // Fast for half a second, slow for half a second, over and over.
    const lurch = (t: number) => Math.floor(t) * 100 + Math.min(t % 1, 0.5) * 160 + Math.max(0, (t % 1) - 0.5) * 40;
    const c = buildCurve(20, lurch, 1000);
    const speeds = [];
    for (let t = 3; t < 17; t += 0.1) speeds.push((curveAt(c, t + 0.1) - curveAt(c, t)) / 0.1);
    expect(Math.max(...speeds) - Math.min(...speeds)).toBeLessThan(15);
    // ...and stays on the music: within a few pixels of where the note is.
    expect(Math.abs(curveAt(c, 10.25) - lurch(10.25))).toBeLessThan(25);
  });
  it("does not smooth across a repeat jumping back", () => {
    const c = buildCurve(10, (t) => (t < 5 ? t * 100 : (t - 5) * 100), 200);
    expect(curveAt(c, 4.9)).toBeGreaterThan(400);
    expect(curveAt(c, 5.05)).toBeLessThan(60);
  });
});

describe("SmoothClock", () => {
  it("runs on between coarse audio updates and snaps after a seek", () => {
    const clock = new SmoothClock();
    clock.read(1, false, 1, 0);
    expect(clock.read(1, true, 1, 100)).toBeCloseTo(1.1, 6);
    expect(clock.read(1, true, 1, 200)).toBeCloseTo(1.2, 6);
    // A late audio update only nudges the clock...
    const nudged = clock.read(1.15, true, 1, 250);
    expect(nudged).toBeGreaterThan(1.15);
    expect(nudged).toBeLessThan(1.25);
    // ...a seek moves it at once.
    expect(clock.read(30, true, 1, 300)).toBe(30);
  });
});

describe("timeAfter", () => {
  it("moves by the distance dragged, both ways, and stops at the ends", () => {
    const c = buildCurve(10, (t) => t * 100, 300);
    expect(timeAfter(c, 5, 200)).toBeCloseTo(7, 2);
    expect(timeAfter(c, 5, -250)).toBeCloseTo(2.5, 2);
    expect(timeAfter(c, 5, 5000)).toBeCloseTo(10, 2);
    expect(timeAfter(c, 5, -5000)).toBe(0);
    expect(timeAfter(c, 5, 0)).toBeCloseTo(5, 2);
  });
  it("goes over a repeat sign to the bars after it, not into the repeated bars (#157)", () => {
    // Bars 1–5 s are played twice: the notes run 0..500 px, jump back at the sign (5 s),
    // then run 0..1000 px: the repeated bars again (to 10 s) and on past the sign.
    const xs = Array.from({ length: 301 }, (_, i) => (i < 100 ? i * 5 : (i - 100) * 5));
    const c = { step: 0.05, xs };
    // From 3 s (300 px), 400 px on is 700 px, past the sign: after the repeat, at 12 s.
    expect(timeAfter(c, 3, 400)).toBeCloseTo(12, 1);
    // Back from there to 300 px is the repeated bars just played, at 8 s.
    expect(timeAfter(c, 12, -400)).toBeCloseTo(8, 1);
    // A short drag stays in the pass being played.
    expect(timeAfter(c, 3, 150)).toBeCloseTo(4.5, 1);
    expect(timeAfter(c, 7, 100)).toBeCloseTo(8, 1);
    expect(timeAfter(c, 7, -100)).toBeCloseTo(6, 1);
    // From the last moment before the sign (4.975 s, still at 495 px), 100 px on is past it.
    expect(timeAfter(c, 4.975, 100)).toBeCloseTo(10.95, 1);
  });
  it("a drag into bars the music skips there lands just past the jump, not at the end (review of #161)", () => {
    // The notes jump forward from 200 px to 500 px at 3 s: the bars between are not played here.
    const c = { step: 1, xs: [0, 100, 200, 500, 600, 700], cuts: [false, false, false, true, false, false] };
    expect(timeAfter(c, 2, 100)).toBe(3);
    expect(timeAfter(c, 3, -100)).toBe(2);
  });
  it("skips a first ending on the second time round on a built curve too", () => {
    // Bars of 1 s and 100 px: 1–4 (4 is the first ending), back to 1, then 1–3 and the
    // second ending at 500 px, skipping the first ending's 300–400 px.
    const c = buildCurve(9, (t) => (t < 4 ? t * 100 : t < 7 ? (t - 4) * 100 : 500 + (t - 7) * 100), 50);
    const on = timeAfter(c, 6.9, 150);
    expect(on).toBeGreaterThanOrEqual(6.9);
    expect(on).toBeLessThan(7.2);
    const back = timeAfter(c, 7.5, -150);
    expect(back).toBeGreaterThan(6.8);
    expect(back).toBeLessThanOrEqual(7.5);
  });
  it("a drag back to where it began stays there, even where the notes stand still", () => {
    // Still at the start (0–1 s) and in the middle (3–4 s), as bars with nothing drawn are.
    const xs = Array.from({ length: 101 }, (_, i) => Math.max(0, Math.min(i, 60) - 20) * 5 + Math.max(0, i - 80) * 5);
    const c = { step: 0.05, xs };
    expect(timeAfter(c, 0.5, 0)).toBe(0.5);
    expect(timeAfter(c, 3.5, 0)).toBe(3.5);
  });
  it("goes over the sign on a built curve too, where the scroll eases into the jump", () => {
    const c = buildCurve(15, (t) => (t < 5 ? t * 100 : (t - 5) * 100), 200);
    // Past the sign, which the second pass reaches at 10 s.
    expect(timeAfter(c, 3, 400)).toBeGreaterThan(10.5);
    expect(timeAfter(c, 3, 400)).toBeLessThan(13.5);
  });
});

describe("slideKeyframes", () => {
  it("follows the curve, every other sample, and keeps a repeat's jump sharp", async () => {
    const { slideKeyframes } = await import("../../src/client/player/slide");
    const xs = [0, 10, 20, 30, 40, 0, 10, 20, 30];
    const frames = slideKeyframes({ step: 0.05, xs }, 5, 2, 25);
    const offsets = frames.map((f) => f.offset as number);
    expect(offsets[0]).toBe(0);
    expect(offsets[offsets.length - 1]).toBe(1);
    expect([...offsets].sort((a, b) => a - b)).toEqual(offsets);
    // Both sides of the jump between samples 4 and 5 are there, one sample apart.
    expect(offsets).toContain(4 / 8);
    expect(offsets).toContain(5 / 8);
    expect(frames.find((f) => f.offset === 4 / 8)!.transform).toBe("translate3d(-35px, -2px, 0)");
    // The playhead shift never scrolls before the start.
    expect(frames[0]!.transform).toBe("translate3d(0px, -2px, 0)");
  });
});

describe("DelayLine (#208)", () => {
  /**
   * Plays frames as Player.vue's tick does: the smoothed player clock goes into the line,
   * and the score shows the line read `delay` ms back. `clock(ms)` is the player's time.
   */
  function run(delay: number, frames: number, clock: (ms: number) => number, playing: (ms: number) => boolean,
    seeks: Record<number, number> = {}) {
    const smooth = new SmoothClock();
    const line = new DelayLine();
    const shown: number[] = [];
    for (let i = 0; i <= frames; i++) {
      const ms = i * 10;
      if (seeks[ms] !== undefined) line.jumpTo(ms, seeks[ms]!);
      const running = playing(ms);
      const played = smooth.read(clock(ms), running, 1, ms);
      if (running) {
        line.push(ms, played, delay);
        shown.push(line.read(ms - delay) ?? played);
      } else {
        line.jumpTo(ms, played);
        shown.push(played);
      }
    }
    return shown;
  }

  it("waits where the play starts until the delay has passed, then moves on smoothly, never back", () => {
    // Paused at 4 s until 100 ms, then playing.
    const shown = run(300, 80, (ms) => (ms < 100 ? 4 : 4 + (ms - 100) / 1000), (ms) => ms >= 100);
    expect(shown.slice(0, 40).every((t) => t === 4)).toBe(true);
    expect(shown[41]).toBeCloseTo(4.02, 2);
    expect(shown[60]).toBeCloseTo(4.2, 2);
    expect(shown[80]).toBeCloseTo(4.4, 2);
    for (let i = 1; i < shown.length; i++) expect(shown[i]!).toBeGreaterThanOrEqual(shown[i - 1]!);
  });

  it("shows a loop's wrap the delay after the player makes it, finishing the round first", () => {
    // Playing from 9 s; at 500 ms the loop wraps from 9.5 s back to 2 s.
    const clock = (ms: number) => (ms < 500 ? 9 + ms / 1000 : 2 + (ms - 500) / 1000);
    const shown = run(300, 100, clock, () => true);
    expect(shown[70]).toBeCloseTo(9.4, 2); // 700 ms: still the last bars of the round
    expect(shown[79]).toBeGreaterThan(9.45);
    expect(shown[81]).toBeLessThan(2.1); // just after 800 ms: the wrap is heard
    expect(shown[100]).toBeCloseTo(2.2, 2);
  });

  it("a seek the singer makes shows at once and waits there for the sound", () => {
    // Playing from 1 s; at 500 ms the singer taps 6 s.
    const clock = (ms: number) => (ms < 500 ? 1 + ms / 1000 : 6 + (ms - 500) / 1000);
    const shown = run(300, 100, clock, () => true, { 500: 6 });
    expect(shown[49]).toBeCloseTo(1.19, 2);
    expect(shown.slice(50, 81).every((t) => t === 6)).toBe(true);
    expect(shown[100]).toBeCloseTo(6.2, 2);
  });

  it("forgets places older than it needs", () => {
    const line = new DelayLine();
    for (let ms = 0; ms <= 10_000; ms += 10) line.push(ms, ms / 1000, 300);
    expect(line.read(0)).toBeCloseTo(8.7, 1);
    expect(line.read(9_700)).toBeCloseTo(9.7, 5);
  });
});
