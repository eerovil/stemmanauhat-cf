import { describe, expect, it } from "vitest";
import { LockScreen, silentWav, SKIP_SECONDS } from "../../src/client/player/lock-screen";

/** A browser's Media Session, keeping the handlers the page set. */
function fakeSession() {
  const handlers = new Map<string, MediaSessionActionHandler | null>();
  const positions: MediaPositionState[] = [];
  const session = {
    metadata: null,
    playbackState: "none",
    setActionHandler: (action: string, h: MediaSessionActionHandler | null) => { handlers.set(action, h); },
    setPositionState: (p: MediaPositionState) => { positions.push(p); },
  };
  return { nav: { mediaSession: session } as unknown as Navigator, session, handlers, positions };
}

describe("silentWav", () => {
  it("is a WAV of silence long enough for Chrome's media controls", async () => {
    const bytes = new Uint8Array(await silentWav().arrayBuffer());
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe("WAVE");
    const view = new DataView(bytes.buffer);
    const rate = view.getUint32(24, true);
    const samples = view.getUint32(40, true);
    expect(samples / rate).toBeGreaterThanOrEqual(5);
    expect(bytes.length).toBe(44 + samples);
    expect(bytes.slice(44).every((b) => b === 128)).toBe(true);
  });
});

describe("LockScreen", () => {
  function make() {
    const f = fakeSession();
    let time = 30;
    const calls: string[] = [];
    const lock = new LockScreen({
      play: () => calls.push("play"),
      pause: () => calls.push("pause"),
      seek: (s) => { calls.push(`seek ${s}`); time = s; },
      time: () => time,
    }, f.nav);
    lock.setSong({ title: "Kokeilulaulu", credits: "säv. X", site: "Stemmanauhat" }, 100);
    return { ...f, lock, calls };
  }

  it("turns the phone's buttons into the player's", () => {
    const { handlers, calls, positions } = make();
    handlers.get("pause")!({ action: "pause" });
    handlers.get("play")!({ action: "play" });
    handlers.get("seekforward")!({ action: "seekforward" });
    handlers.get("seekbackward")!({ action: "seekbackward", seekOffset: 5 });
    handlers.get("seekto")!({ action: "seekto", seekTime: 500 });
    expect(positions.at(-1)!.position).toBe(100);
    handlers.get("seekbackward")!({ action: "seekbackward", seekOffset: 1000 });
    expect(calls).toEqual(["pause", "play", `seek ${30 + SKIP_SECONDS}`, `seek ${30 + SKIP_SECONDS - 5}`, "seek 100", "seek 0"]);
  });

  it("shows the song's place and tempo, and lets go of everything when the song closes", () => {
    const { lock, session, handlers, positions } = make();
    lock.setRate(0.8);
    expect(positions.at(-1)).toEqual({ duration: 100, playbackRate: 0.8, position: 30 });
    lock.destroy();
    expect(session.playbackState).toBe("none");
    expect(session.metadata).toBeNull();
    expect([...handlers.values()].every((h) => h === null)).toBe(true);
  });

  it("does nothing in a browser without Media Session", () => {
    const lock = new LockScreen({ play() {}, pause() {}, seek() {}, time: () => 0 }, {} as Navigator);
    expect(() => { lock.setSong({ title: "a", credits: "", site: "b" }, 10); lock.showPosition(); lock.destroy(); }).not.toThrow();
  });
});
