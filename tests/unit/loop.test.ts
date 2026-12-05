import { describe, expect, it } from "vitest";
import { checkWait, LOOP_CHECK_MAX, LoopGuard, loopFrom, moveEnd, passAt, reachedEnd, spanOf, validLoop } from "../../src/client/player/loop";
import { parseTiming, passesOf } from "../../src/client/player/timing";

// Bar 0, then bar 1 played twice (a repeat), then bars 2 and 3: 2 s a bar.
const timing = parseTiming({
  version: 1, measures: 4, duration: 10,
  points: [
    [0, 0, 0], [1, 0, 1], [2, 0, 2],
    [2, 1, 0], [3, 1, 1], [4, 1, 2],
    [4, 1, 0], [5, 1, 1], [6, 1, 2],
    [6, 2, 0], [8, 2, 2],
    [8, 3, 0], [10, 3, 2],
  ],
});
const passes = passesOf(timing);

describe("passesOf", () => {
  it("lists each play-through of each bar in play order", () => {
    expect(passes).toEqual([
      { start: 0, measure: 0, round: 1 },
      { start: 2, measure: 1, round: 1 },
      { start: 4, measure: 1, round: 2 },
      { start: 6, measure: 2, round: 1 },
      { start: 8, measure: 3, round: 1 },
    ]);
  });
});

describe("passesOf with an empty bar", () => {
  it("counts the rounds of the bars that are kept", () => {
    // Bar 1 is empty the first time (starts with bar 2), then played on a repeat.
    const empty = parseTiming({
      version: 1, measures: 3, duration: 6,
      points: [[0, 0, 0], [2, 0, 2], [2, 1, 0], [2, 2, 0], [4, 2, 2], [4, 1, 0], [6, 1, 2]],
    });
    expect(passesOf(empty)).toEqual([
      { start: 0, measure: 0, round: 1 },
      { start: 2, measure: 2, round: 1 },
      { start: 4, measure: 1, round: 1 },
    ]);
  });
});

describe("the practice loop", () => {
  it("knows which play-through is playing", () => {
    expect(passAt(passes, 0)).toBe(0);
    expect(passAt(passes, 3.9)).toBe(1);
    expect(passAt(passes, 4)).toBe(2);
    expect(passAt(passes, 99)).toBe(4);
  });
  it("runs from its first bar's start to where its last bar ends", () => {
    expect(spanOf(passes, { from: 1, to: 2 }, 10)).toEqual([2, 6]);
    expect(spanOf(passes, { from: 3, to: 4 }, 10)).toEqual([6, 10]);
  });
  it("starts at the bar playing now, four bars long, shorter at the end", () => {
    expect(loopFrom(passes, 0.5)).toEqual({ from: 0, to: 3 });
    expect(loopFrom(passes, 7)).toEqual({ from: 3, to: 4 });
  });
  it("keeps a remembered loop only while it fits the song", () => {
    expect(validLoop({ from: 1, to: 3 }, passes)).toEqual({ from: 1, to: 3 });
    expect(validLoop({ from: 1, to: 5 }, passes)).toBeNull();
    expect(validLoop({ from: 3, to: 1 }, passes)).toBeNull();
    expect(validLoop("5-8", passes)).toBeNull();
    expect(validLoop(undefined, passes)).toBeNull();
  });
  it("moves one end a bar at a time, pushing the other along, within the song", () => {
    expect(moveEnd({ from: 1, to: 2 }, "to", 1, 5)).toEqual({ from: 1, to: 3 });
    expect(moveEnd({ from: 1, to: 2 }, "from", 2, 5)).toEqual({ from: 3, to: 3 });
    expect(moveEnd({ from: 1, to: 2 }, "to", -2, 5)).toEqual({ from: 0, to: 0 });
    expect(moveEnd({ from: 0, to: 4 }, "to", 1, 5)).toEqual({ from: 0, to: 4 });
  });
  it("starts over once the music reaches the end, a frame early, and only once", () => {
    expect(reachedEnd(5.9, 5.98, 6)).toBe(true);
    expect(reachedEnd(5.5, 5.9, 6)).toBe(false);
    expect(reachedEnd(5.98, 6.01, 6)).toBe(false);
    // A seek past the end from outside the loop is not reaching it.
    expect(reachedEnd(8, 9, 6)).toBe(false);
  });
  it("checks again just before the end at the tempo, and at least twice a second", () => {
    expect(checkWait(5.6, 6, 1)).toBeCloseTo(0.37, 5);
    expect(checkWait(5.8, 6, 1)).toBeCloseTo(0.17, 5);
    expect(checkWait(5.8, 6, 0.5)).toBeCloseTo(0.34, 5);
    expect(checkWait(1, 6, 1)).toBe(LOOP_CHECK_MAX);
    expect(checkWait(5.969, 6, 1)).toBe(0.005);
  });

  it("waits the longest once the music is past the end, as no start-over is due (review of #150)", () => {
    expect(checkWait(6.5, 6, 1)).toBe(LOOP_CHECK_MAX);
    expect(checkWait(5.97, 6, 1)).toBe(LOOP_CHECK_MAX);
  });

  describe("LoopGuard", () => {
    it("starts the loop over when the music crosses the end", () => {
      const g = new LoopGuard();
      g.moved(2, 0);
      expect(g.reached(2, 6, 10, 1)).toBe(false);
      expect(g.reached(5.9, 6, 20, 1)).toBe(false);
      expect(g.reached(6.01, 6, 30, 1)).toBe(true);
    });

    it("never takes a seek past the end for a crossing, while the player still reports its old place", () => {
      const g = new LoopGuard();
      g.moved(3, 0);
      g.reached(5, 6, 10, 1);
      // The singer seeks to 7 s; the synth reports 5.1 s twice before it takes the seek.
      g.moved(7, 100);
      expect(g.reached(5.1, 6, 110, 1)).toBe(false);
      expect(g.reached(5.12, 6, 130, 1)).toBe(false);
      expect(g.reached(7.02, 6, 150, 1)).toBe(false);
      expect(g.reached(7.5, 6, 650, 1)).toBe(false);
      expect(g.place(7.5)).toBe(7.5);
    });

    it("after its own start-over, waits for the music back at the start before the next", () => {
      const g = new LoopGuard();
      g.moved(2, 0);
      g.reached(2.01, 6, 5, 1);
      g.reached(5.9, 6, 10, 1);
      expect(g.reached(6.0, 6, 20, 1)).toBe(true);
      g.moved(2, 20);
      expect(g.place(6.01)).toBe(2);
      expect(g.reached(6.01, 6, 30, 1)).toBe(false);
      expect(g.reached(2.01, 6, 40, 1)).toBe(false);
      expect(g.reached(6.0, 6, 4000, 1)).toBe(true);
    });

    it("a one-bar loop: the synth's old place at the end, right after the start-over, is not a new crossing (review of #150)", () => {
      const g = new LoopGuard();
      g.moved(2, 0);
      g.reached(2.01, 4, 5, 1);
      g.reached(3.9, 4, 1900, 1);
      expect(g.reached(3.98, 4, 1980, 1)).toBe(true);
      g.moved(2, 1980);
      // The synth reports the old end twice more before it takes the seek.
      expect(g.reached(3.98, 4, 1990, 1)).toBe(false);
      expect(g.reached(3.99, 4, 2000, 1)).toBe(false);
      expect(g.reached(2.03, 4, 2010, 1)).toBe(false);
      expect(g.reached(3.98, 4, 3970, 1)).toBe(true);
    });

    it("a slower tempo allows less progress since the seek", () => {
      const g = new LoopGuard();
      g.moved(2, 0);
      expect(g.reached(2.6, 6, 500, 0.5)).toBe(false);
      expect(g.place(2.6)).toBe(2);
      expect(g.reached(2.3, 6, 520, 0.5)).toBe(false);
      expect(g.place(2.3)).toBe(2.3);
    });

    it("plans from the seek's place until the player reports it, and gives up waiting after a second", () => {
      const g = new LoopGuard();
      g.moved(5.5, 0);
      expect(g.place(1)).toBe(5.5);
      expect(g.reached(1, 6, 500, 1)).toBe(false);
      // A seek the player never reports counts as done after a second: the music is where it says.
      expect(g.reached(1.1, 6, 1100, 1)).toBe(false);
      expect(g.place(1.2)).toBe(1.2);
    });

    it("a seek into the loop just before the end still starts over once the music crosses it", () => {
      const g = new LoopGuard();
      g.moved(5.9, 0);
      expect(g.reached(6.2, 6, 600, 1)).toBe(true);
    });
  });
});
