import { expect, it } from "vitest";
import { degree, pitch, scaleOf } from "../../src/client/player/pitch";

it("returns silence or a fractional MIDI key across the choir's range", () => {
  expect(pitch(new Float32Array(2048), 48000)).toBeNull();
  for (const rate of [44100, 48000]) {
    for (const key of [40, 55, 60.5, 69, 84]) {
      const hz = 440 * 2 ** ((key - 69) / 12);
      const samples = Float32Array.from({ length: 2048 }, (_, i) => .2 * Math.sin(i * 2 * Math.PI * hz / rate));
      expect(Math.abs(pitch(samples, rate)! - key)).toBeLessThan(.2);
    }
  }
});

it("places key signature notes on the same step, including across octaves", () => {
  expect(degree(60, scaleOf(0))).toBe(28);
  expect(degree(66, scaleOf(1))).toBe(31);
  expect(degree(66, scaleOf(0))).toBe(31.5);
  expect(degree(58, scaleOf(-1))).toBe(27);
  expect(degree(59, scaleOf(-7))).toBe(28);
  expect(degree(60, scaleOf(7))).toBe(27);
});
