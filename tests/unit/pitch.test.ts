import { expect, it } from "vitest";
import { SustainedBass, followPair, ConcertBleed, concertPitch, degree, FadingNote, playbackLeak, pitch, QuietVoice, SoftPartials, scaleOf, VoiceLevel } from "../../src/client/player/pitch";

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

it("can hear a filtered octave from quiet odd partials without snapping to the score", () => {
  const db = spectrum([178,-76], [356,-45], [534,-71]);
  const measured = 69 + 12 * Math.log2(178 / 440);
  expect(pitch(db, 2, -60, undefined, () => 53)).toBeCloseTo(measured, 2);
  expect(pitch(db, 2, -60, undefined, () => 50)).toBeCloseTo(measured + 12, 2);
  expect(pitch(db, 2, -60, hz => hz === 178, () => 53)).toBeCloseTo(measured + 12, 2);
  expect(pitch(db, 2, -60, () => true, () => 53)).toBeNull();
  const voice = new VoiceLevel();
  expect(voice.read(db, 2, 0, undefined, () => 53)).toBeCloseTo(measured, 2);
  const sparse = spectrum([356,-45], [534,-71]);
  expect(voice.read(sparse, 2, .04, undefined, () => 53)).toBeNull();
  expect(voice.read(sparse, 2, .08, undefined, () => 53)).toBeCloseTo(measured + 12, 2);
  expect(voice.read(sparse, 2, .24, undefined, () => 53)).toBeCloseTo(measured + 12, 2);
  const clear = spectrum([356,-45]);
  expect(voice.read(db, 2, 1, undefined, () => 53)).toBeCloseTo(measured, 2);
  expect(voice.read(clear, 2, 1.04, undefined, () => 53)).toBeNull();
  expect(voice.read(clear, 2, 1.08, undefined, () => 53)).toBeCloseTo(measured + 12, 2);
});

it("keeps the playback veto for notes but needs a recurring peak to veto a quiet octave clue", () => {
  const db = spectrum([178,-76], [356,-45], [534,-71]);
  const history = [0, .04, .08].map(time => ({ time, db: spectrum([180,-28], [532,-32]) }));
  const echo = (hz: number, level: number, quiet?: boolean) =>
    playbackLeak(history, 2, .08, hz, level, quiet);
  expect(echo(178, -76)).toBe(true);
  expect(pitch(db, 2, -60, echo, () => 53)).toBeCloseTo(53.33, 1);
  for (const frame of history) frame.db = spectrum([178,-28]);
  expect(pitch(db, 2, -60, echo, () => 53)).toBeCloseTo(65.33, 1);
  expect(playbackLeak(history, 2, .4, 178, -76, true)).toBe(false);
  expect(playbackLeak(history, 2, .4, 178, -76)).toBe(true);
  expect(pitch(spectrum([178,-60]), 2, -60, echo, () => 53)).toBeNull();
});

it("keeps the measured bass when concert suppression leaves its second or third harmonic", () => {
  expect(concertPitch(63.9, 51.9, 52)).toBe(51.9);
  expect(concertPitch(70.9, 51.9, 52)).toBe(51.9);
  expect(concertPitch(null, 51.9, 52)).toBeNull();
  expect(concertPitch(64, null, 52)).toBe(64);
  expect(concertPitch(64, 64, 52)).toBe(64);
  expect(concertPitch(64, 52, null)).toBe(64);
  expect(concertPitch(64, 52, 64)).toBe(64);
  expect(concertPitch(59, 52, 52)).toBe(59);
});

it("follows a fading pitch for at most 250 ms and never starts from quiet sound", () => {
  const voice = new VoiceLevel(), fade = new FadingNote();
  const read = (time: number, db: Float32Array) =>
    fade.read(voice.read(db, 2, time), time, voice, db, 2, undefined, () => null);
  const soft = spectrum([198, -66]), normal = spectrum([196, -54]);
  expect(read(0, soft)).toBeNull();
  read(.04, normal);
  read(.08, normal);
  expect(read(.12, soft)).toBeNull();
  for (const t of [.16, .20, .24]) read(t, normal);
  for (const t of [.28, .32, .36, .40, .44, .48]) expect(read(t, soft)).toBeCloseTo(55.18, 1);
  expect(read(.52, soft)).toBeNull();
});

it("ends a fade on silence, a different pitch, playback, a pending jump or a time gap", () => {
  const soft = spectrum([196, -66]);
  for (const reason of ["silence", "change", "echo", "jump", "gap", "adaptive"]) {
    const voice = new VoiceLevel(), fade = new FadingNote();
    const echo = () => reason === "echo";
    for (const t of [0, .04, .08]) fade.read(55, t, voice, soft, 2, echo, () => null);
    if (reason === "jump") voice.candidate = 67;
    if (reason === "adaptive") voice.floor = -54;
    const db = reason === "silence" ? spectrum() : reason === "change" ? spectrum([294, -66]) : soft;
    const now = reason === "gap" ? .2 : .12;
    expect(fade.read(null, now, voice, db, 2, echo, () => null)).toBeNull();
    expect(fade.read(null, now + .04, new VoiceLevel(), soft, 2, undefined, () => null)).toBeNull();
  }
});

it("recovers a steady weak voice, rejecting silence, gaps and sustained playback", () => {
  const voice = new VoiceLevel();
  const stable = (db: Float32Array, echo: Parameters<typeof pitch>[3], hint: number | null, end = .08) => {
    const q = new QuietVoice();
    for (const time of [0, .04]) expect(q.read(null, time, voice, db, 2, echo, hint)).toBeNull();
    return q.read(null, end, voice, db, 2, echo, hint);
  };
  const faint = spectrum([110, -79], [220, -83]);
  expect(stable(faint, () => false, 50)).toBeCloseTo(45, 1);
  expect(stable(faint, () => true, 45)).toBeNull();
  expect(stable(faint, () => false, 45, .3)).toBeNull();
  expect(stable(spectrum(), () => false, 45)).toBeNull();
  const adjacent = (_hz: number, _db: number, narrow?: boolean) => !narrow;
  expect(stable(faint, adjacent, 45)).toBeNull();
  expect(stable(spectrum([220,-76]), adjacent, 45)).toBeNull();
  expect(stable(spectrum([220,-76],[110,-96]), adjacent, 45)).toBeNull();
  expect(stable(faint, adjacent, null)).toBeNull();
});

it("adapts to mic gain and raises the quiet cutoff immediately when noise rises", () => {
  const voice = new VoiceLevel();
  const quiet = new QuietVoice();
  const read = (t: number, noise: number, peak: number) => {
    const db = spectrum().fill(noise);
    db[98] = peak;
    const key = voice.read(db, 2, t, () => false);
    return quiet.read(key, t, voice, db, 2, () => false, 55);
  };
  expect(read(0, -122, -92)).toBeNull();
  expect(read(.04, -122, -92)).toBeCloseTo(55, 1);
  const low = voice.quietFloor;
  expect(read(.08, -99, -92)).toBeNull();
  expect(voice.quietFloor).toBeGreaterThan(low);
  expect(read(.12, -122, -92)).toBeNull();
  expect(voice.quietFloor).toBeGreaterThan(low);
  expect(read(.16, -122, -92)).toBeCloseTo(55, 1);
});

it("vetoes a matching playback onset even before playback peaks recur", () => {
  const h = [{ time: .08, db: spectrum([196, -58]) }];
  expect(playbackLeak(h, 2, .08, 196, -84, true, true)).toBe(true);
  expect(playbackLeak(h, 2, .08, 196, -84, true)).toBe(false);
});

it("recovers a measured quiet pitch across changing partials, never from the score alone", () => {
  const part = new SoftPartials();
  const read = (time: number, db: Float32Array, hint: number | null = 55) =>
    part.read(null, time, db, 2, [{ time, db: spectrum([210, -40]) }], 2, -82, hint);
  const target = 69 + 12 * Math.log2(198 / 440);
  expect(read(0, spectrum([198, -77]))).toBeNull();
  expect(read(.04, spectrum([396, -70], [594, -79]))).toBeCloseTo(target, 2);
  expect(read(.08, spectrum([396, -70]))).toBeNull();
  expect(read(.12, spectrum())).toBeNull();
  expect(read(.16, spectrum([198, -77]), null)).toBeNull();
  expect(read(.2, spectrum([198, -77]))).toBeCloseTo(target, 2);
  expect(read(.4, spectrum([198, -77]))).toBeNull();
  expect(read(.44, spectrum([198, -77]), 44)).toBeCloseTo(target, 2);
  expect(part.read(49, .48, spectrum(), 2, [], 0, -82, 55)).toBe(49);
});

it("qualifies quiet tones without a score and only breaks equal acoustic scores with it", () => {
  for (const hint of [55, 57, null]) {
    const recover = (db: Float32Array) => {
      const part = new SoftPartials();
      const read = (time: number) => part.read(null, time, db, 2, [{ time, db: spectrum() }], 2, -82, hint);
      expect(read(0)).toBeNull();
      return read(.04);
    };
    expect(recover(spectrum([220,-77]))).toBeCloseTo(57, 1);
    expect(recover(spectrum([196,-79], [220,-77]))).toBeCloseTo(57, 1);
    expect(recover(spectrum([196,-77], [220,-77]))).toBeCloseTo(hint ?? 55, 1);
    expect(recover(spectrum([440,-74], [660,-78]))).toBeCloseTo(57, 1);
    const voice = new QuietVoice(), level = new VoiceLevel();
    const read = (t: number) => voice.read(null, t, level, spectrum([220,-72]), 2, () => false, hint);
    expect(read(0)).toBeNull();
    expect(read(.04)).toBeCloseTo(57, 1);
  }
});

it("rejects a delayed copy of the previous concert chord even after a matching sung note", () => {
  const part = new SoftPartials();
  const history = [{ time: 0, db: spectrum([196,-40], [392,-41]) },
    { time: .1, db: spectrum([220,-40]) }];
  part.read(55, .06, spectrum(), 2, history, 2, -85, 55);
  expect(part.read(null, .1, spectrum([196,-66], [392,-67]), 2, history, 2, -85, 55)).toBeNull();
});

it("hears a louder singer joining a single backing tone after quiet leakage", () => {
  const filter = new ConcertBleed();
  const tone = (db: number) => Object.assign(new Float32Array(110).fill(-128), { 18: db });
  const ref = tone(-14);
  const read = (frame: number, db: number) => {
    const mic = tone(db);
    const leaked = playbackLeak([{ time: frame * .04, db: ref }], 11, frame * .04, 198, db);
    const concert = filter.read(mic, 11, ref, 11, frame * .04);
    return leaked || !!concert?.reject;
  };
  for (let i = 0; i < 10; i++) expect(read(i, -42)).toBe(true);
  for (let i = 10; i < 20; i++) read(i, -22);
  expect(read(20, -22)).toBe(false);
});

it("releases the concert veto after sustained moderate excess and resets it across gaps", () => {
  const filter = new ConcertBleed();
  const ref = new Float32Array(110).fill(-80);
  for (const i of [10, 16, 26, 40, 46]) ref[i] = -38;
  const read = (t: number, extra: number) => filter.read(
    Object.assign(ref.slice(), { 46: -38 + extra }), 10, ref, 10, t)?.reject;
  for (let i = 0; i < 6; i++) read(i * .04, 0);
  expect(read(.24, 9)).toBe(true);
  expect(read(.28, 9)).toBe(true);
  expect(read(.32, 9)).toBe(false);
  expect(read(.6, 9)).toBeUndefined();
});

it("follows a nearby measured voice when its octave rises above the backing chord", () => {
  const backing = spectrum([668, -38], [834, -42], [1000, -44], [362, -58]);
  const mix = spectrum([668, -49], [834, -42], [1000, -49], [182, -50], [362, -44]);
  const read = (key: number | null, floor = -70, ref = backing) =>
    followPair(key, mix, 2, floor, ref, 2);
  expect(read(52.2)).toBeCloseTo(69 + 12 * Math.log2(181.5 / 440), 3);
  expect(read(null)).toBeNull();
  expect(read(52.2, -49)).toBe(52.2);
  expect(read(52.2, -70, spectrum([364, -47]))).toBe(52.2);
  expect(read(42)).toBe(42);
  expect(followPair(52.2, spectrum([182, -50], [340, -44]), 2, -70, backing, 2)).toBe(52.2);
});

it("bridges brief dropouts only while two independent bass peaks continue", () => {
  const pair = spectrum([164, -34], [328, -42]);
  const bass = new SustainedBass();
  const read = (t: number, key: number | null, mic = pair, ref = spectrum([164, -50])) =>
    bass.read(key, t, mic, 2, -48, ref, 2);
  expect(read(0, 52)).toBe(52);
  expect(read(.033, 40)).toBe(40);
  expect(read(.066, 40)).toBeCloseTo(52, 0);
  expect(read(.1, null)).toBeCloseTo(52, 0);
  expect(read(.133, null, spectrum([164, -34]))).toBeNull();
  expect(read(.15, null)).toBeNull();
  expect(read(.18, null)).toBeNull();
  read(.3, 52);
  read(.33, null);
  expect(read(.36, null, pair, spectrum([164, -35]))).toBeNull();
  expect(read(.39, null, spectrum())).toBeNull();
});

it("allows a real bass descent even when the previous octave remains audible", () => {
  const bass = new SustainedBass();
  const mix = spectrum([146, -45], [292, -48], [584, -32]);
  for (const t of [0, .033, .066, .1, .133, .166, .2]) {
    const key = t === 0 ? 50 : 38;
    expect(bass.read(key, t, mix, 2, -55, spectrum([146, -62]), 2)).toBe(key);
  }
});
