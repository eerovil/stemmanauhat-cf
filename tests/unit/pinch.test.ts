import { describe, expect, it } from "vitest";
import { pinchZoom, wheelPixels, wheelScale } from "../../src/client/player/pinch";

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
});
