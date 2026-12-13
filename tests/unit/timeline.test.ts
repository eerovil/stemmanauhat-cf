import { describe, expect, it } from "vitest";
import { hintTime, mapLoop, mapTime, samePass } from "../../src/client/player/timeline";
import { parseTiming, passesOf } from "../../src/client/player/timing";

// The piano: bars 0 and 1, 2 s a bar, then bar 1 repeated.
const piano = parseTiming({
  version: 1, measures: 2, duration: 6,
  points: [[0, 0, 0], [2, 0, 4], [2, 1, 0], [4, 1, 4], [4, 1, 0], [6, 1, 4]],
});
// The concert: a 1 s lead-in, the same sung twice (two verses), 3 s a bar.
const concert = parseTiming({
  version: 1, measures: 2, duration: 20,
  points: [
    [1, 0, 0], [4, 0, 4], [4, 1, 0], [7, 1, 4], [7, 1, 0], [10, 1, 4],
    [10, 0, 0], [13, 0, 4], [13, 1, 0], [16, 1, 4], [16, 1, 0], [19, 1, 4],
  ],
});
const pp = passesOf(piano);
const cp = passesOf(concert);

describe("samePass", () => {
  it("finds the same bar's same round", () => {
    expect(samePass(pp, 2, cp)).toBe(2);
    expect(samePass(cp, 2, pp)).toBe(2);
  });
  it("counts a second verse's rounds again from the first", () => {
    // Concert bar 0 round 2 (verse 2) is the piano's bar 0; bar 1 round 4 is its round 2.
    expect(samePass(cp, 3, pp)).toBe(0);
    expect(samePass(cp, 5, pp)).toBe(2);
  });
});

describe("mapTime", () => {
  it("keeps the bar and beat", () => {
    // Piano 3 s: bar 1, beat 2 → concert 5.5 s.
    expect(mapTime(piano, pp, concert, cp, 3)).toBeCloseTo(5.5);
    expect(mapTime(concert, cp, piano, pp, 5.5)).toBeCloseTo(3);
  });
  it("puts the start and the lead-in at the other's start", () => {
    expect(mapTime(concert, cp, piano, pp, 0.5)).toBe(0);
    expect(mapTime(piano, pp, concert, cp, 0)).toBe(0);
  });
  it("keeps a late beat in the same play-through when the bar repeats", () => {
    // Piano 5.5 s: bar 1's second time, beat 3 → concert 7 + 3 × 0.75 = 9.25 s, not the first time's 6.25 s.
    expect(mapTime(piano, pp, concert, cp, 5.5)).toBeCloseTo(9.25);
    expect(mapTime(concert, cp, piano, pp, 9.25)).toBeCloseTo(5.5);
    // The first time's late beat stays in the first time.
    expect(mapTime(piano, pp, concert, cp, 3.5)).toBeCloseTo(6.25);
  });
  it("carries the second verse to the piano's one", () => {
    // Concert 11.5 s: verse 2, bar 0, beat 2 → piano 1 s.
    expect(mapTime(concert, cp, piano, pp, 11.5)).toBeCloseTo(1);
  });
});

describe("mapLoop", () => {
  it("carries both ends", () => {
    expect(mapLoop({ from: 1, to: 2 }, pp, cp)).toEqual({ from: 1, to: 2 });
    expect(mapLoop({ from: 4, to: 5 }, cp, pp)).toEqual({ from: 1, to: 2 });
  });
  it("gives null when the ends would cross", () => {
    // Concert verse 1 bar 1 (2nd time) to verse 2 bar 0: on the piano bar 1 to bar 0.
    expect(mapLoop({ from: 2, to: 3 }, cp, pp)).toBeNull();
  });
});

it("maps hints only inside covered concert and score segments, including repeated rounds", () => {
  const at = (t: number, target = piano) => hintTime(concert, cp, target, passesOf(target), t);
  expect(at(.9)).toBeNull();
  expect(at(1)).toBe(0);
  expect(at(4)).toBe(2);
  expect(at(9.25)).toBeCloseTo(5.5);
  expect(at(11.5)).toBeCloseTo(1);
  expect(at(19)).toBeNull();
  const partial = parseTiming({ ...piano, points: [[0, 0, 0], [2, 0, 2], [2, 1, 0]] });
  expect(at(2.5, partial)).toBeNull();
  expect(at(3.25, partial)).toBeNull();
  expect(at(4, partial)).toBeNull();
  expect(hintTime(partial, passesOf(partial), piano, pp, 2.1)).toBeNull();
  expect(hintTime(piano, pp, piano, pp, 2.3)).toBe(2.3);
});
