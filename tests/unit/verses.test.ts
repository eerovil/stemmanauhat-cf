import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTiming, passesOf } from "../../src/client/player/timing";
import { roundsAt, runStart, timesPlayed, unreached, verseFor, wordLines, type VoiceWords } from "../../src/client/player/verses";

// The made-up song of make-verses.py, a second a bar: 1 2 3, 1 2 3, 1 2 4 5 6 (bars here are 0-based).
const passes = passesOf(parseTiming(JSON.parse(readFileSync("tests/fixtures/verses/timing.json", "utf8"))));

describe("verseFor", () => {
  it("is the verse of the time round, and the first one where the bar has no such verse", () => {
    expect([1, 2, 3].map((round) => verseFor([1, 2, 3], round, 3))).toEqual([1, 2, 3]);
    expect(verseFor([1, 2], 3, 3)).toBe(1);
  });
  it("is the only one there is, whatever its number", () => {
    expect([1, 2, 3].map((round) => verseFor([2], round, 3))).toEqual([2, 2, 2]);
  });
  it("starts again from the first verse when a recording sings the song around again", () => {
    expect([3, 4, 5].map((round) => verseFor([1, 2], round, 2))).toEqual([1, 2, 1]);
    expect([4, 5, 6].map((round) => verseFor([1, 2, 3], round, 3))).toEqual([1, 2, 3]);
  });
  it("shows a recording the verses the score has words for but does not repeat", () => {
    expect([1, 2, 3, 4].map((round) => verseFor([1, 2, 3], round, 1))).toEqual([1, 2, 3, 1]);
  });
});

describe("unreached", () => {
  it("names the lines no time round reaches", () => {
    expect(unreached([1, 2, 3], 1)).toEqual([2, 3]);
    expect(unreached([1, 2, 3], 3)).toEqual([]);
    // A third ending sung once and written with lines 3 and 4: the first time round shows 3.
    expect(unreached([3, 4], 1)).toEqual([4]);
  });
});

describe("timesPlayed", () => {
  it("counts each bar's play-throughs", () => {
    expect([...timesPlayed(passes)]).toEqual([[0, 3], [1, 3], [2, 2], [3, 1], [4, 1], [5, 1]]);
  });
});

describe("runStart", () => {
  it("is where the music last jumped back", () => {
    expect([0, 2, 3, 5, 6, 10].map((i) => runStart(passes, i))).toEqual([0, 0, 3, 3, 6, 6]);
  });
});

describe("roundsAt", () => {
  const at = (index: number, loop: { from: number; to: number } | null = null, hidden?: (bar: number) => boolean) => {
    const rounds = roundsAt(passes, index, loop, hidden);
    return [0, 1, 2, 3, 4, 5].map((bar) => rounds.get(bar));
  };
  it("shows every bar as it is first sung at the start", () => {
    expect(at(0)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(at(-1)).toEqual(at(0));
  });
  it("keeps the words of a bar on the screen until the music jumps back", () => {
    expect(at(1)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(at(2)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(at(3)).toEqual([2, 2, 2, 1, 1, 1]);
  });
  it("changes a bar off the screen to its next verse as it ends", () => {
    expect(at(1, null, () => true)).toEqual([2, 1, 1, 1, 1, 1]);
    expect(at(2, null, (bar) => bar === 0)).toEqual([2, 1, 1, 1, 1, 1]);
    expect(at(2, null, () => true)).toEqual([2, 2, 1, 1, 1, 1]);
  });
  it("keeps the last words of a bar that is not sung again", () => {
    expect(at(6)).toEqual([3, 3, 2, 1, 1, 1]);
    expect(at(10)).toEqual([3, 3, 2, 1, 1, 1]);
  });
  it("keeps to the loop's own verses while one runs, and not outside it", () => {
    const loop = { from: 3, to: 5 };
    const off = () => true;
    expect(at(4, null, off)).toEqual([3, 2, 2, 1, 1, 1]);
    expect(at(4, loop, off)).toEqual([2, 2, 2, 1, 1, 1]);
    expect(at(1, loop, off)).toEqual(at(1, null, off));
  });
  it("copes with no bars", () => {
    expect(roundsAt([], 0).size).toBe(0);
  });
});

describe("wordLines", () => {
  const words = (measure: number, voice: number, verses: number[], rounds: number): VoiceWords =>
    ({ staff: 0, measure, voice, verses, rounds });
  it("puts a voice's verses on one line", () => {
    const w = words(0, 1, [1, 2, 3], 3);
    const line = wordLines([w]);
    expect([1, 2, 3].map((v) => line(w, v))).toEqual([0, 0, 0]);
  });
  it("gives two voices sung at once a line each, the same one all through the song", () => {
    const [upper, lower, alone] = [words(0, 1, [1], 1), words(0, 2, [2], 1), words(1, 2, [2], 1)];
    const line = wordLines([alone, upper, lower]);
    expect([line(upper, 1), line(lower, 2), line(alone, 2)]).toEqual([0, 1, 1]);
  });
  it("never puts two voices sung at once on one line, whatever their other bars share", () => {
    // Bar 0: voice 1 from 1, voice 2 from 2. Bar 1: voice 2 from 2, voice 1 from 3.
    const [a1, a2, b2, b3] = [words(0, 1, [1], 1), words(0, 2, [2], 1), words(1, 2, [2], 1), words(1, 1, [3], 1)];
    const line = wordLines([a1, a2, b2, b3]);
    expect([line(a1, 1), line(a2, 2), line(b2, 2), line(b3, 3)]).toEqual([0, 1, 1, 2]);
  });
  it("puts lines no time round reaches under the others, a line each", () => {
    const w = words(0, 1, [1, 2, 3], 1);
    const line = wordLines([w]);
    expect([1, 2, 3].map((v) => line(w, v))).toEqual([0, 1, 2]);
  });
});
