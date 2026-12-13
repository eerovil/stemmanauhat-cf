import { expect, it } from "vitest";
import { degree, pitch, scaleOf, VoiceLevel } from "../../src/client/player/pitch";

// Web Audio spectra in dB. The browser test also exercises the FFT with real oscillators.
function spectrum(...peaks: [number, number][]) {
  const db = new Float32Array(2100).fill(-Infinity);
  for (const [hz, level] of peaks) db[hz / 2] = level;
  return db;
}

it("interpolates fractional pitches across the choir range at common sample rates", () => {
  for (const rate of [44100, 48000, 96000]) {
    const bin = rate / (rate > 55000 ? 8192 : 4096);
    for (const key of [40, 55, 60.5, 69, 84]) {
      const hz = 440 * 2 ** ((key - 69) / 12);
      const db = Float32Array.from({ length: 512 }, (_, i) => -20 - 5 * (i - hz / bin) ** 2);
      expect(pitch(db, bin)).toBeCloseTo(key, 1);
    }
  }
});

it("tracks the stronger tone even when the pair has a lower common period", () => {
  expect(pitch(spectrum([196, -20], [294, -26]), 2)).toBeCloseTo(55, 1);
  expect(pitch(spectrum([196, -26], [294, -20]), 2)).toBeCloseTo(62, 1);
  expect(pitch(spectrum([110, -22], [220, -18], [330, -21], [392, -20]), 2)).toBeCloseTo(45, 1);
  expect(pitch(spectrum([110, -40], [220, -18]), 2)).toBeCloseTo(57, 1);
});

it("keeps the louder note of a fifth when both notes have overtones", () => {
  const voice = new VoiceLevel();
  const lower = spectrum([196, -20], [294, -26], [392, -26], [588, -32]);
  const higher = spectrum([196, -26], [294, -20], [392, -32], [588, -26]);
  expect(voice.read(lower, 2, 0)).toBeCloseTo(55, 1);
  expect(voice.read(lower, 2, .04)).toBeCloseTo(55, 1);
  expect(voice.read(higher, 2, .08)).toBeCloseTo(62, 1);
  expect(pitch(spectrum([220, -20], [330, -26], [440, -26], [660, -32]), 2)).toBeCloseTo(57, 1);
  // A fifth harmonic supplies independent evidence for the missing bass.
  expect(pitch(spectrum([220, -20], [330, -26], [440, -26], [550, -29], [660, -32]), 2)).toBeCloseTo(45, 1);
});

it("rejects silence, broadband noise and faint playing during a rest, then accepts a softer phrase", () => {
  const level = new VoiceLevel();
  expect(level.read(spectrum(), 2, 0)).toBeNull();
  expect(level.read(Float32Array.from({ length: 2048 }, (_, i) => -50 + i % 4), 2, .1)).toBeNull();
  expect(level.read(spectrum([294, -64]), 2, .2)).toBeNull();
  expect(level.read(spectrum([196, -20]), 2, .3)).toBeCloseTo(55, 1);
  expect(level.read(spectrum([294, -46]), 2, .4)).toBeNull();
  expect(level.read(spectrum([294, -46]), 2, 2)).toBeCloseTo(62, 1);
});

it("places key signature notes on the same step, including across octaves", () => {
  expect(degree(60, scaleOf(0))).toBe(28);
  expect(degree(66, scaleOf(1))).toBe(31);
  expect(degree(66, scaleOf(0))).toBe(31.5);
  expect(degree(58, scaleOf(-1))).toBe(27);
  expect(degree(59, scaleOf(-7))).toBe(28);
  expect(degree(60, scaleOf(7))).toBe(27);
});

it("finds a bass fundamental behind stronger overtones even when playback hides the root", () => {
  const bass = spectrum([110, -48], [220, -20], [330, -25], [440, -26]);
  expect(pitch(bass, 2, -60, hz => hz < 150, () => 45)).toBeCloseTo(45, 1);
  expect(pitch(bass, 2, -60, () => true)).toBeNull();
  expect(pitch(spectrum([220, -20], [330, -26]), 2)).toBeCloseTo(57, 1);
});

it("drops a brief octave spike but follows a sustained leap and a fresh start", () => {
  const voice = new VoiceLevel();
  const low = spectrum([110, -20]), high = spectrum([220, -20]);
  expect(voice.read(low, 2, 0)).toBeCloseTo(45, 1);
  expect(voice.read(high, 2, .04)).toBeNull();
  expect(voice.read(low, 2, .08)).toBeCloseTo(45, 1);
  expect(voice.read(high, 2, .12)).toBeNull();
  expect(voice.read(high, 2, .16)).toBeCloseTo(57, 1);
  expect(voice.read(low, 2, 2)).toBeCloseTo(45, 1);
});

it("uses the part only to break a supported fifth tie, whatever the upper octave level", () => {
  for (const volume of [-32, -44, -Infinity]) {
    const db = spectrum([196, -20], [294, -26], [392, -26], [588, volume]);
    for (const [hint, key] of [[43, 43], [55, 55], [62, 62], [68, 55]] as const) {
      expect(pitch(db, 2, -60, undefined, () => hint)).toBeCloseTo(key, 1);
    }
    expect(pitch(db, 2)).toBeCloseTo(55, 1);
    expect(pitch(db, 2, -60, hz => hz === 294, () => 62)).toBeCloseTo(55, 1);
  }
  const sharp = spectrum([198, -20], [298, -26], [396, -26]);
  expect(pitch(sharp, 2, -60, undefined, () => 55)).toBeCloseTo(69 + 12 * Math.log2(198 / 440), 3);
  const clear = spectrum([196, -20], [294, -26], [392, -26], [490, -26]);
  expect(pitch(clear, 2, -60, undefined, () => 55)).toBeCloseTo(43, 1);
  expect(pitch(spectrum([196, -20]), 2, -60, undefined, () => 43)).toBeCloseTo(55, 1);
  expect(pitch(spectrum(), 2, -60, undefined, () => 43)).toBeNull();
});

it("requires the acoustic winner and the chosen family to pass independently", () => {
  const weak = spectrum([196, -20], [294, -30], [392, -26]);
  expect(pitch(weak, 2, -60, undefined, () => 62)).toBeCloseTo(55, 1);
  const db = spectrum([196, -20], [294, -26], [392, -26]);
  expect(pitch(db, 2, -24, undefined, () => 62)).toBeCloseTo(55, 1);
  expect(pitch(db, 2, -19, undefined, () => 62)).toBeNull();
  expect(pitch(db, 2, -18, undefined, () => 43)).toBeNull();
});

it("keeps raw playback in both level gates and never lets one burst confirm a false bass", () => {
  const reject = (hz: number) => hz === 600;
  const level = new VoiceLevel();
  expect(level.read(spectrum([600, -10], [196, -25]), 2, 0, reject)).toBeNull();
  expect(level.read(spectrum([600, -10], [196, -15]), 2, .04, reject)).toBeCloseTo(55, 1);
  expect(level.read(spectrum([196, -29]), 2, .08)).toBeNull();
  expect(level.read(spectrum([196, -20]), 2, 1)).toBeCloseTo(55, 1);
  expect(level.read(spectrum([98, -20]), 2, 1.04)).toBeNull();
  const db = spectrum([196, -20], [294, -26], [392, -26]);
  expect(level.read(db, 2, 1.08)).toBeCloseTo(55, 1);
  expect(level.read(db, 2, 1.12, undefined, () => 43)).toBeNull();
  expect(level.read(db, 2, 1.16, undefined, () => 43)).toBeCloseTo(43, 1);
});
