import { afterEach, expect, it, vi } from "vitest";
import { useMicrophone } from "../../src/client/player/microphone";

vi.mock("vue", () => ({ ref: (value: unknown) => ({ value }), onBeforeUnmount: () => {} }));
vi.mock("../../src/client/i18n", () => ({ t: { value: {} } }));
afterEach(() => vi.unstubAllGlobals());

type Peaks = [number, number][];
async function setup(concert = false) {
  const track = () => ({ enabled: true, muted: false, readyState: "live", stop: vi.fn() });
  const rig = {
    now: 0, peaks: [] as Peaks, backing: [] as Peaks, track: track(), state: "running",
    fail: "", capture: vi.fn((): { getTracks(): ReturnType<typeof track>[]; getAudioTracks(): ReturnType<typeof track>[] } => ({
      getTracks: () => [rig.track],
      getAudioTracks: () => rig.fail === "empty" ? [] : [rig.track],
    })),
  };
  class Player {
    paused = false;
    muted = false;
    volume = 1;
    captureStream?: typeof rig.capture = rig.capture;
  }
  let player = new Player();
  class Meter {
    context = { get state() { return rig.state; }, sampleRate: 8192, get currentTime() { return rig.now; }, createAnalyser: () => new Meter() };
    frequencyBinCount = 2048;
    connect() {}
    disconnect() {}
    getFloatFrequencyData(data: Float32Array) {
      if (rig.fail === "read") throw Error();
      data.fill(-100);
      for (const [hz, db] of rig.backing) data[hz / 2] = db;
    }
  }
  class Input extends Meter {
    getFloatFrequencyData(data: Float32Array) {
      data.fill(-100);
      for (const [hz, db] of rig.peaks) data[hz / 2] = db;
    }
  }
  vi.stubGlobal("AnalyserNode", Meter);
  vi.stubGlobal("HTMLAudioElement", Player);
  vi.stubGlobal("AudioContext", class {
    sampleRate = 8192;
    createAnalyser() { return new Input(); }
    createMediaStreamSource() {
      if (rig.fail === "attach") throw Error();
      return new Meter();
    }
    async resume() {}
    async close() {}
  });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({
    getAudioTracks: () => [{}], getTracks: () => [],
  }) } });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", new EventTarget());
  const direct = new Meter();
  const mic = useMicrophone(() => null, () => concert ? player as unknown as HTMLAudioElement :
    direct as unknown as AnalyserNode, () => {}, () => {});
  await mic.toggle();
  return { rig, mic, player, track, switchPlayer: () => { player = new Player(); },
    read(time: number, hint: number | null = 55, fresh = false) {
      rig.now = time;
      return mic.read(fresh, () => hint, concert);
    } };
}

it("keeps the clear upper octave after a written bass, with and without a quiet gap", async () => {
  const { rig, mic, read: sample } = await setup();
  for (const gap of [false, true]) {
    const read = (time: number) => {
      return sample(time, 53, time === 0);
    };
    rig.peaks = [[176, -48], [350, -55]];
    expect(read(0)).toBeCloseTo(53, 0);
    expect(read(.04)).toBeCloseTo(53, 0);
    if (gap) {
      rig.peaks = [[350, -70]];
      for (let i = 2; i < 9; i++) read(i * .04);
    }
    rig.peaks = [[350, -55]];
    const start = gap ? .36 : .08;
    if (!gap) expect(read(start)).toBeNull();
    else read(start);
    expect(read(start + .04)).toBeCloseTo(69 + 12 * Math.log2(350 / 440), 2);
  }
  await mic.toggle();
});

it("leaves a pending jump blank and never returns to the previous bass on weak clues", async () => {
  for (const concert of [false, true]) for (const hint of [45, 50, null]) {
    const { rig, read } = await setup(concert);
    rig.backing = [[90, -35], [142, -38]];
    rig.peaks = [[110, -45]];
    for (let i = 0; i < 6; i++) expect(read(i * .033, hint)).toBeCloseTo(45, 1);
    rig.peaks = [[220, -45], [110, -76], [330, -71]];
    expect(read(.198, hint)).toBeNull();
    for (let i = 7; i < 38; i++) expect(read(i * .033, hint)).toBeCloseTo(57, 1);
  }
});

it("keeps a clear winner over a quieter nearby pair", async () => {
  const { rig, read } = await setup(true);
  rig.backing = [[90, -35], [142, -38]];
  for (const hint of [53, 55, null]) for (const db of [-44, -45]) {
    rig.peaks = [[196, -40], [182, -50], [364, db]];
    for (let i = 0; i < 10; i++) expect(read(i * .033, hint, !i)).toBeCloseTo(55, 1);
  }
});

it("never restores filtered playback over an independent octave or third harmonic", async () => {
  const { rig, read } = await setup(true);
  rig.backing = [[196, -4]];
  for (const hz of [392, 588]) for (const hint of [55, null, 57]) {
    rig.peaks = [[196, -25], [hz, -32]];
    for (let i = 0; i < 8; i++) expect(read(i * .04, hint, !i)).toBeCloseTo(69 + 12 * Math.log2(hz / 440), 2);
    rig.peaks = [[196, -25]];
    for (let i = 8; i < 18; i++) expect(read(i * .04, hint)).toBeNull();
  }
});

it("withholds marks during comparison loss and filters the first recovered frame", async () => {
  for (const failure of ["attach", "read", "empty", "ended", "muted", "disabled", "suspended", "replaced"]) {
    const { rig, player, read, track, mic } = await setup(true);
    rig.peaks = [[196, -25], [392, -32]];
    if (failure === "attach" || failure === "empty") rig.fail = failure;
    else expect(read(0)).toBeCloseTo(55, 1);
    rig.backing = [[196, -4]];
    if (failure === "ended") rig.track.readyState = "ended";
    if (failure === "muted") rig.track.muted = true;
    if (failure === "disabled") rig.track.enabled = false;
    if (failure === "replaced") rig.track = track();
    if (failure === "suspended") rig.state = "suspended";
    rig.fail = failure;
    expect(read(.04)).toBeNull();
    expect(rig.track.stop).toHaveBeenCalledOnce();
    rig.track = track();
    rig.state = "running";
    rig.fail = "";
    expect(read(.99)).toBeNull();
    expect(rig.capture).toHaveBeenCalledOnce();
    expect(read(1.05)).toBeCloseTo(67, 1);
    expect(rig.capture).toHaveBeenCalledTimes(2);
    expect(player.paused).toBe(false);
    expect(mic.active.value).toBe(true);
  }
});

it("distinguishes unsupported capture, silence, mute, pause, a new source and restart", async () => {
  const { rig, player, read, mic, switchPlayer } = await setup(true);
  rig.peaks = [[196, -25], [392, -32]];
  delete player.captureStream;
  expect(read(0)).toBeNull();
  player.captureStream = rig.capture;
  expect(read(.03)).toBeCloseTo(55, 1);
  rig.backing = [[196, -4]];
  player.paused = true;
  expect(read(.06)).toBeNull();
  player.paused = false;
  player.muted = true;
  expect(read(.09)).toBeCloseTo(55, 1);
  player.muted = false;
  expect(read(.12)).toBeCloseTo(67, 1);
  player.volume = 0;
  expect(read(.15)).toBeCloseTo(55, 1);
  player.volume = 1;
  rig.fail = "attach";
  expect(read(.18)).toBeNull();
  switchPlayer();
  rig.fail = "";
  expect(read(.21)).toBeCloseTo(67, 1);
  rig.fail = "read";
  expect(read(.24)).toBeNull();
  await mic.toggle();
  rig.fail = "";
  await mic.toggle();
  expect(read(.27)).toBeCloseTo(67, 1);
});

it("does not recover a quiet family below 12 percent or fade into playback", async () => {
  const { rig, read } = await setup(true);
  rig.peaks = [[196, -48]];
  for (let i = 0; i < 4; i++) expect(read(i * .04)).toBeCloseTo(55, 1);
  rig.backing = [[196, -20]];
  rig.peaks = [[196, -65]];
  expect(read(.16)).toBeNull();
  rig.peaks = [[196, -65], [392, -78]];
  for (let i = 5; i < 15; i++) expect(read(i * .04, 67)).toBeNull();
});

it("recovers a steady quiet voice under a louder excluded playback peak", async () => {
  for (const concert of [true, false]) {
    const { rig, read } = await setup(concert);
    const hz = concert ? 146 : 262;
    rig.backing = [[220, -20]];
    rig.peaks = [[220, -63], [hz, -70]];
    expect(read(0)).toBeNull();
    for (let i = 1; i < 8; i++) expect(read(i * .04)).toBeCloseTo(69 + 12 * Math.log2(hz / 440), 2);
    rig.peaks = [[220, -63]];
    expect(read(.32)).toBeNull();
  }
});
