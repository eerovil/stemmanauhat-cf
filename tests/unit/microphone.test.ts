import { afterEach, expect, it, vi } from "vitest";
import { useMicrophone } from "../../src/client/player/microphone";

vi.mock("vue", () => ({ ref: (value: unknown) => ({ value }), onBeforeUnmount: () => {} }));
vi.mock("../../src/client/i18n", () => ({ t: { value: {} } }));
afterEach(() => vi.unstubAllGlobals());

it("keeps the clear upper octave after a written bass, with and without a quiet gap", async () => {
  let now = 0, peaks: [number, number][] = [];
  class Meter {
    context = { sampleRate: 8192, get currentTime() { return now; }, createAnalyser: () => new Meter() };
    frequencyBinCount = 2048;
    connect() {}
    disconnect() {}
    getFloatFrequencyData(data: Float32Array) { data.fill(-110); }
  }
  class Input extends Meter {
    getFloatFrequencyData(data: Float32Array) {
      super.getFloatFrequencyData(data);
      for (const [hz, db] of peaks) data[hz / 2] = db;
    }
  }
  vi.stubGlobal("AnalyserNode", Meter);
  vi.stubGlobal("HTMLAudioElement", class {});
  vi.stubGlobal("AudioContext", class {
    sampleRate = 8192;
    createAnalyser() { return new Input(); }
    createMediaStreamSource() { return new Meter(); }
    async resume() {}
    async close() {}
  });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({
    getAudioTracks: () => [{}], getTracks: () => [],
  }) } });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", new EventTarget());
  const backing = new Meter() as unknown as AnalyserNode;
  const mic = useMicrophone(() => null, () => backing, () => {}, () => {});
  await mic.toggle();
  for (const gap of [false, true]) {
    const read = (time: number) => {
      now = time;
      return mic.read(time === 0, () => 53);
    };
    peaks = [[176, -48], [350, -55]];
    expect(read(0)).toBeCloseTo(53, 0);
    expect(read(.04)).toBeCloseTo(53, 0);
    if (gap) {
      peaks = [[350, -70]];
      for (let i = 2; i < 9; i++) read(i * .04);
    }
    peaks = [[350, -55]];
    const start = gap ? .36 : .08;
    if (!gap) expect(read(start)).toBeNull();
    else read(start);
    expect(read(start + .04)).toBeCloseTo(69 + 12 * Math.log2(350 / 440), 2);
  }
  await mic.toggle();
});
