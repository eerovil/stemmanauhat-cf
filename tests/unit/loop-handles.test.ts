import { describe, expect, it } from "vitest";
import { AREA_PAD, barNear, HANDLE_WIDTH, dragTo, EDGE, EDGE_SPEED, edgeSpeed, handleSpots, measuresOf, MID_HANDLE, passOfMeasure, type BarBox } from "../../src/client/player/loop-handles";
import type { Pass } from "../../src/client/player/timing";

// Bar 0, bar 1 twice (a repeat), bars 2 and 3.
const passes: Pass[] = [
  { start: 0, measure: 0, round: 1 },
  { start: 2, measure: 1, round: 1 },
  { start: 4, measure: 1, round: 2 },
  { start: 6, measure: 2, round: 1 },
  { start: 8, measure: 3, round: 1 },
];

// Two rows of two bars, 100 px wide; the second row 100 px lower.
const boxes: BarBox[] = [
  { measure: 0, x0: 0, x1: 100, top: 0, bottom: 50 },
  { measure: 1, x0: 100, x1: 200, top: 0, bottom: 50 },
  { measure: 2, x0: 0, x1: 100, top: 100, bottom: 150 },
  { measure: 3, x0: 100, x1: 200, top: 100, bottom: 150 },
];

describe("barNear", () => {
  it("finds the bar under a point, the nearest on its row, and the nearest row", () => {
    expect(barNear(boxes, 150, 20)).toBe(1);
    expect(barNear(boxes, 260, 120)).toBe(3);
    expect(barNear(boxes, 10, 80)).toBe(2);
    expect(barNear(boxes, -30, -40)).toBe(0);
    expect(barNear([], 0, 0)).toBeNull();
  });
});

describe("passOfMeasure", () => {
  it("picks the play-through of a repeated bar nearest the handle", () => {
    expect(passOfMeasure(passes, 1, 0)).toBe(1);
    expect(passOfMeasure(passes, 1, 4)).toBe(2);
    expect(passOfMeasure(passes, 3, 0)).toBe(4);
    expect(passOfMeasure(passes, 9, 0)).toBeNull();
  });
});

describe("measuresOf", () => {
  it("lists the song bars a loop plays", () => {
    expect([...measuresOf(passes, { from: 1, to: 3 })]).toEqual([1, 2]);
  });
});

describe("handleSpots", () => {
  it("puts the middle handle halfway along the bottom edge in the one-line view", () => {
    const spots = handleSpots(boxes.slice(0, 2), 0, 1, true)!;
    expect(spots.from).toEqual({ x: 0, top: -AREA_PAD, bottom: 50 + AREA_PAD });
    expect(spots.to).toEqual({ x: 200, top: -AREA_PAD, bottom: 50 + AREA_PAD });
    expect(spots.mid).toEqual({ x: 100, top: 50 + AREA_PAD - MID_HANDLE / 2, bottom: 50 + AREA_PAD + MID_HANDLE / 2 });
  });

  it("puts it under the last bar in the page view, on one row or over two", () => {
    expect(handleSpots(boxes.slice(0, 2), 0, 1, false)!.mid.x).toBe(150);
    const spots = handleSpots(boxes.slice(1, 3), 1, 2, false)!;
    expect(spots.from.x).toBe(100);
    expect(spots.to).toEqual({ x: 100, top: 100 - AREA_PAD, bottom: 150 + AREA_PAD });
    expect(spots.mid.x).toBe(50);
    expect(spots.mid.top).toBe(150 + AREA_PAD - MID_HANDLE / 2);
  });

  it("puts the ends on the loop's first and last play-through across a repeat, not the first and last bar drawn", () => {
    // Bar 3, then back over the repeat to bar 1: drawn bar 1 comes first.
    const spots = handleSpots([boxes[0]!, boxes[2]!, boxes[3]!], 2, 0, false)!;
    expect(spots.from.x).toBe(0);
    expect(spots.from.top).toBe(100 - AREA_PAD);
    expect(spots.to.x).toBe(100);
    expect(spots.to.top).toBe(-AREA_PAD);
    expect(spots.mid.x).toBe(50);
  });

  it("puts each end on its own piece of a bar drawn in several", () => {
    const pieces: BarBox[] = [
      { measure: 5, x0: 0, x1: 100, top: 0, bottom: 50 },
      { measure: 5, x0: 100, x1: 200, top: 0, bottom: 50 },
    ];
    const spots = handleSpots(pieces, 5, 5, true)!;
    expect([spots.from.x, spots.to.x, spots.mid.x]).toEqual([0, 200, 100]);
  });

  it("splits the ends' handles top and bottom when they stand at one place", () => {
    // Bar 2, then back over a repeat to bar 1: the start's line is the end's.
    const spots = handleSpots(boxes.slice(0, 2), 1, 0, true)!;
    expect(spots.from.x).toBe(100);
    expect(spots.to.x).toBe(100);
    expect(spots.from).toEqual({ x: 100, top: -AREA_PAD, bottom: 25 });
    expect(spots.to).toEqual({ x: 100, top: 25, bottom: 50 + AREA_PAD });
    // Further apart than a handle's width, each keeps its whole height.
    const apart = handleSpots([boxes[0]!, { ...boxes[1]!, x0: 100 + HANDLE_WIDTH, x1: 200 }], 1, 0, true)!;
    expect(apart.from.bottom).toBe(50 + AREA_PAD);
  });

  it("puts the middle handle on a shaded bar, never in the gap between bars a repeat shades apart", () => {
    // Bar 4, back over a repeat to bar 1, on one line: bars 2 and 3 between them are not looped.
    const line: BarBox[] = [
      { measure: 0, x0: 0, x1: 100, top: 0, bottom: 50 },
      { measure: 3, x0: 300, x1: 380, top: 0, bottom: 50 },
    ];
    const x = handleSpots(line, 3, 0, true)!.mid.x;
    expect(x).toBe(90);
    expect(line.some((b) => x >= b.x0 && x <= b.x1)).toBe(true);
  });

  it("is none with nothing drawn", () => {
    expect(handleSpots([], 0, 0, true)).toBeNull();
  });
});

describe("dragTo", () => {
  const start = { from: 1, to: 3 };
  it("moves the start, never past the end", () => {
    expect(dragTo("from", start, 0, 0, 5)).toEqual({ from: 0, to: 3 });
    expect(dragTo("from", start, 4, 0, 5)).toEqual({ from: 3, to: 3 });
  });
  it("moves the end, never before the start", () => {
    expect(dragTo("to", start, 4, 0, 5)).toEqual({ from: 1, to: 4 });
    expect(dragTo("to", start, 0, 0, 5)).toEqual({ from: 1, to: 1 });
  });
  it("moves the whole loop, keeping its length inside the song", () => {
    expect(dragTo("mid", start, 3, 2, 5)).toEqual({ from: 2, to: 4 });
    expect(dragTo("mid", start, 4, 2, 5)).toEqual({ from: 2, to: 4 });
    expect(dragTo("mid", start, 0, 2, 5)).toEqual({ from: 0, to: 2 });
    expect(dragTo("mid", start, 2, 2, 5)).toEqual(start);
  });
});

describe("edgeSpeed", () => {
  it("scrolls only near the line's edges, faster nearer them", () => {
    expect(edgeSpeed(200, 0, 400)).toBe(0);
    expect(edgeSpeed(0, 0, 400)).toBe(-EDGE_SPEED);
    expect(edgeSpeed(400 - EDGE / 2, 0, 400)).toBe(EDGE_SPEED / 2);
    expect(edgeSpeed(500, 0, 400)).toBe(EDGE_SPEED);
  });
});
