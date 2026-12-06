import { describe, expect, it } from "vitest";
import { hiddenDockOffset, lineOffset } from "../../src/client/player/vertical";

describe("lineOffset", () => {
  it("puts 40 % of the spare room above a line that fits", () => {
    expect(lineOffset(300, 200, { top: 0, bottom: 50 })).toBeCloseTo(-40);
  });
  it("centres your staff when the line does not fit", () => {
    expect(lineOffset(200, 400, { top: 150, bottom: 250 })).toBe(100);
  });
  it("keeps the score's top and bottom edges on screen", () => {
    expect(lineOffset(200, 400, { top: 0, bottom: 60 })).toBe(0);
    expect(lineOffset(200, 400, { top: 340, bottom: 400 })).toBe(200);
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
