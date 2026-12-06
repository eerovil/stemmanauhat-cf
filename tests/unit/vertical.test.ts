import { describe, expect, it } from "vitest";
import { hiddenDockOffset, lineOffset, withLyrics } from "../../src/client/player/vertical";

describe("the one-line view's place up and down (eeron-omat-taskit#345)", () => {
  it("puts the spare room 40 % above and 60 % below a line that fits", () => {
    expect(lineOffset(400, 300, { top: 100, bottom: 200 })).toBe(-40);
  });

  it("centres your staff with its lyrics when the line does not fit", () => {
    // Line 1000 tall in a 400 box; your staff 450–650: its middle 550 at the box's middle.
    expect(lineOffset(400, 1000, { top: 450, bottom: 650 })).toBe(350);
  });

  it("never moves past the line's top or bottom", () => {
    expect(lineOffset(400, 1000, { top: 0, bottom: 150 })).toBe(0);
    expect(lineOffset(400, 1000, { top: 850, bottom: 1000 })).toBe(600);
  });

  it("puts the top of a staff taller than the box at the top", () => {
    expect(lineOffset(400, 2000, { top: 700, bottom: 1300 })).toBe(700);
    expect(lineOffset(400, 2000, { top: 1500, bottom: 2000 })).toBe(1500);
    expect(lineOffset(400, 2000, { top: 1700, bottom: 2200 })).toBe(1600);
  });

  it("leaves a line without your staff at its top", () => {
    expect(lineOffset(400, 1000, null)).toBe(0);
  });
});

describe("a staff's span with its lyrics", () => {
  it("reaches down to the next staff's top, the lowest one to the drawing's bottom", () => {
    const spans = new Map([
      [2, { top: 300, bottom: 360 }],
      [0, { top: 0, bottom: 60 }],
      [1, { top: 150, bottom: 210 }],
    ]);
    const out = withLyrics(spans, 480);
    expect(out.get(0)).toEqual({ top: 0, bottom: 150 });
    expect(out.get(1)).toEqual({ top: 150, bottom: 300 });
    expect(out.get(2)).toEqual({ top: 300, bottom: 480 });
  });

  it("never shrinks a span", () => {
    const out = withLyrics(new Map([["a", { top: 0, bottom: 200 }], ["b", { top: 150, bottom: 300 }]]), 250);
    expect(out.get("a")).toEqual({ top: 0, bottom: 200 });
    expect(out.get("b")).toEqual({ top: 150, bottom: 300 });
  });
});

describe("hiddenDockOffset", () => {
  // The dock takes 65 px: the box is 250 px with it and 315 px without.
  const shown = (score: number, span: { top: number; bottom: number }) => lineOffset(250, score, span);
  it("does not move a line that fits", () => {
    const s = shown(200, { top: 0, bottom: 50 });
    expect(hiddenDockOffset(s, 315, 200)).toBe(s);
  });
  it("keeps the place of a line centred on a middle staff, showing more below", () => {
    const s = shown(500, { top: 200, bottom: 300 });
    expect(s).toBe(125);
    expect(hiddenDockOffset(s, 315, 500)).toBe(125);
  });
  it("keeps the top staff's line at the top", () => {
    expect(hiddenDockOffset(shown(500, { top: 0, bottom: 80 }), 315, 500)).toBe(0);
  });
  it("slides down for the bottom staff instead of leaving white below", () => {
    const s = shown(500, { top: 420, bottom: 500 });
    expect(s).toBe(250);
    expect(hiddenDockOffset(s, 315, 500)).toBe(185);
  });
  it("shows the whole line from its top once it fits without the dock", () => {
    expect(hiddenDockOffset(shown(300, { top: 220, bottom: 300 }), 315, 300)).toBe(0);
  });
});
