import { describe, expect, it } from "vitest";
import { ZOOMS, nextZoom, pinchZoom, wheelPixels, wheelScale } from "../../src/client/player/pinch";

describe("pinch zoom (#151)", () => {
  it("follows the fingers from where the pinch started", () => {
    expect(pinchZoom(1, 1.5, 0.5, 2)).toBe(1.5);
    expect(pinchZoom(1.2, 0.5, 0.5, 2)).toBe(0.6);
  });

  it("stays within the smallest and largest size", () => {
    expect(pinchZoom(1.5, 3, 0.5, 2)).toBe(2);
    expect(pinchZoom(0.6, 0.1, 0.5, 2)).toBe(0.5);
  });

  it("keeps whole percents", () => {
    expect(pinchZoom(1, 1.23456, 0.5, 2)).toBe(1.23);
  });

  it("makes the score bigger when the trackpad pinches out (the wheel goes up)", () => {
    expect(wheelScale(-10, 0)).toBeGreaterThan(1);
    expect(wheelScale(10, 0)).toBeLessThan(1);
    // Going out and back the same amount lands where it began.
    expect(wheelScale(-25, 0) * wheelScale(25, 0)).toBeCloseTo(1);
  });

  it("counts Firefox's line steps as pixels", () => {
    expect(wheelPixels(3, 1)).toBe(48);
    expect(wheelPixels(3, 0)).toBe(3);
    expect(wheelScale(1, 1)).toBeCloseTo(wheelScale(16, 0));
  });

  it("steps the −/+ buttons to the next size from wherever a pinch left it", () => {
    const sizes = [0.5, 0.6, 0.7, 1, 1.15, 1.3, 1.5, 2];
    expect(nextZoom(sizes, 1.23, 1)).toBe(1.3);
    expect(nextZoom(sizes, 1.23, -1)).toBe(1.15);
    expect(nextZoom(sizes, 0.55, 1)).toBe(0.6);
    expect(nextZoom(sizes, 1, 1)).toBe(1.15);
    expect(nextZoom(sizes, 1, -1)).toBe(0.7);
    expect(nextZoom(sizes, 2, 1)).toBe(2);
    expect(nextZoom(sizes, 0.5, -1)).toBe(0.5);
  });

  it("goes down to 30 % with the player's own sizes (eeron-omat-taskit#345)", () => {
    const lo = ZOOMS[0]!, hi = ZOOMS[ZOOMS.length - 1]!;
    expect(lo).toBe(0.3);
    expect(hi).toBe(2);
    expect(pinchZoom(0.6, 0.1, lo, hi)).toBe(0.3);
    expect(pinchZoom(0.5, 0.7, lo, hi)).toBe(0.35);
    expect(nextZoom(ZOOMS, 0.5, -1)).toBe(0.4);
    expect(nextZoom(ZOOMS, 0.4, -1)).toBe(0.3);
    expect(nextZoom(ZOOMS, 0.3, -1)).toBe(0.3);
    expect(nextZoom(ZOOMS, 0.3, 1)).toBe(0.4);
    expect(nextZoom(ZOOMS, 0.35, -1)).toBe(0.3);
  });
});
