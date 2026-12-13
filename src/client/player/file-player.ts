import { words } from "../i18n";
import { BasicMIDI } from "spessasynth_core";
import { CEILING_DB, OUTPUT_GAIN, partChannels, SOUNDFONT_URL } from "./midi";
import { DEFAULT_OTHERS, mixLevels } from "./mix";
import type { FromWorker, ToWorker } from "./render-worker";

/**
 * Firefox on Android crackles through Web Audio on Eero's phone, whatever feeds
 * it: the synth's audio worklet, an empty worklet, even a finished buffer with
 * nothing else running. The same music as a plain audio file plays cleanly
 * (tested 2026-10-10 on eerovil/stemmanauhat-cf#3). There the song is rendered
 * in a worker with the same synth and piano, one track per part, mixed into a
 * WAV file and played by an <audio> element. A mix change re-mixes and swaps the
 * file at the same spot; a tempo change renders again (Eero did not want the
 * browser's own time-stretching).
 */
export function wantsFilePlayback(userAgent = navigator.userAgent): boolean {
  return /Android/.test(userAgent) && /Firefox\//.test(userAgent);
}

/** Low enough for Firefox to keep up while the page animates (see wav.ts); Eero heard no difference from 32 kHz. */
const SAMPLE_RATE = 22050;
/** Where the Web Audio player's limiter sits. */
const CEILING = 10 ** (CEILING_DB / 20);

export class FilePlayer {
  entrances: ({ start: number; end: number } | null)[] = [];
  onEnded: () => void = () => {};
  private master = 0;
  private others = DEFAULT_OTHERS;
  private own = true;
  private wanted = false;
  /** The song position (not the file's) while paused or while a new file loads. */
  private position = 0;
  private rate = 1;
  /** The tempo the playing file was rendered at: file seconds × fileRate = song seconds. */
  private fileRate = 1;
  private swapping = false;
  private url: string | null = null;
  private requested = 0;
  private waitForMix = false;

  /** Opening cue and return to normal playback both need the new mix from the first note. */
  prepareMix() {
    this.waitForMix = true;
    window.clearTimeout(this.remix);
    this.request();
  }
  private remix: number | undefined;
  private readonly audio = new Audio();

  private constructor(private readonly worker: Worker, private readonly count: number) {
    this.audio.preload = "auto";
    this.audio.addEventListener("ended", () => {
      this.wanted = false;
      this.position = this.audio.duration * this.fileRate;
      this.onEnded();
    });
    // Paused by the phone (a call, headphones out): paused for the page too, where it stopped, so
    // one tap on Soita goes on from there. Not while a new file goes in, nor an old event after play().
    this.audio.addEventListener("pause", () => {
      if (this.swapping || !this.audio.paused || this.audio.ended || !this.wanted) return;
      this.position = this.audio.currentTime * this.fileRate;
      this.wanted = false;
    });
    worker.onmessage = (event: MessageEvent<FromWorker>) => this.receive(event.data);
  }

  private progress: (fraction: number) => void = () => {};
  private onRendered: (() => void) | null = null;

  static async create(midiUrl: string, partNames: string[], log: (m: string) => void = () => {}): Promise<FilePlayer> {
    const [soundfont, midi] = await Promise.all([SOUNDFONT_URL, midiUrl].map(async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url === SOUNDFONT_URL ? "piano" : "MIDI"}: HTTP ${r.status}`);
      return r.arrayBuffer();
    }));
    const channels = partChannels(BasicMIDI.fromArrayBuffer(midi!.slice(0)), partNames);
    const worker = new Worker(new URL("./render-worker.ts", import.meta.url), { type: "module" });
    const player = new FilePlayer(worker, channels.length);
    player.progress = (f) => log(`${words().preparingSound} ${Math.round(f * 100)} %`);
    const init: ToWorker = { type: "init", soundfont: soundfont!, midi: midi!, sampleRate: SAMPLE_RATE, partChannels: channels };
    worker.postMessage(init, [soundfont!, midi!]);
    log(words().preparingSound);
    // Only render here. The first file is mixed once the player has set the
    // singer's part and mix (straight after this returns), so playback never
    // starts on a default mix that is swapped out a moment later.
    await new Promise<void>((resolve) => {
      player.onRendered = resolve;
      const render: ToWorker = { type: "render", rate: 1 };
      worker.postMessage(render);
    });
    player.mixLater();
    return player;
  }

  levels(): number[] {
    return mixLevels(this.count, this.master, this.others, this.own);
  }

  effectiveLevels(): number[] {
    return this.levels();
  }

  setMaster(index: number): void { this.master = index; this.mixLater(); }
  setOthers(level: number): void { this.others = level; this.mixLater(); }
  setOwn(on: boolean): void { this.own = on; this.mixLater(); }
  get playing(): boolean { return this.wanted; }
  /**
   * An <audio> element plays the file, so the audio clock is a silent one of its own: it
   * wakes the page on time for a practice loop with the screen off (player/loop.ts), where
   * a hidden page's timers come late. Made at the first play, from the singer's tap.
   */
  private clock: AudioContext | null = null;
  get audioContext(): AudioContext | null { return this.clock; }
  get running(): boolean { return this.wanted && !this.swapping && !this.audio.paused; }

  time(): number {
    return this.running ? this.audio.currentTime * this.fileRate : this.position;
  }

  /** Must be called straight from the singer's tap, like the Web Audio player's. */
  async play(): Promise<void> {
    this.wanted = true;
    try {
      this.clock ??= new AudioContext();
      void this.clock.resume().catch(() => {});
    } catch { /* no Web Audio: a loop then wakes on a timer */ }
    if (this.waitForMix || this.swapping || !this.url) return;
    this.moveTo(this.position);
    await this.audio.play();
  }

  pause(): void {
    if (this.running) this.position = this.time();
    this.wanted = false;
    this.audio.pause();
  }

  seek(seconds: number): void {
    this.position = Math.max(0, seconds);
    if (!this.swapping && this.url) this.moveTo(this.position);
  }

  /** Renders the song again at the new tempo, once the tapping stops. */
  setRate(rate: number): void {
    if (rate === this.rate) return;
    this.rate = rate;
    this.mixLater(400);
  }

  /**
   * Moves the file to a song position, but only when it is not there already:
   * a seek makes the audio element stop and buffer again, which stuttered the
   * start of playback on Firefox for Android.
   */
  private moveTo(seconds: number): void {
    const target = seconds / this.fileRate;
    if (Math.abs(this.audio.currentTime - target) > 0.05) this.audio.currentTime = target;
  }

  sounding(): boolean {
    return this.running;
  }

  destroy(): void {
    window.clearTimeout(this.remix);
    void this.clock?.close().catch(() => {});
    this.audio.pause();
    this.worker.terminate();
    if (this.url) URL.revokeObjectURL(this.url);
  }

  /** Changes come in bursts (a slider, tapping the tempo): make the file once they settle. */
  private mixLater(wait = 150): void {
    window.clearTimeout(this.remix);
    this.remix = window.setTimeout(() => this.request(), wait);
  }

  private request(): void {
    const message: ToWorker = {
      type: "make", id: ++this.requested, rate: this.rate, gains: this.levels(), outputGain: OUTPUT_GAIN, ceiling: CEILING,
      master: this.master, own: this.own,
    };
    this.worker.postMessage(message);
  }

  private receive(m: FromWorker): void {
    if (m.type === "progress") { this.progress(m.fraction); return; }
    if (m.type === "rendered") { this.entrances = m.entrances; this.onRendered?.(); this.onRendered = null; return; }
    if (m.type === "error") throw new Error(m.message);
    // Only the newest request counts; an older file would undo a later change.
    if (m.id !== this.requested) return;
    this.waitForMix = false;
    void this.swap(m.wav, m.rate);
  }

  /** Puts the new file in at the song position the old one had reached. */
  private async swap(wav: ArrayBuffer, rate: number): Promise<void> {
    if (this.running) this.position = this.time();
    this.swapping = true;
    const old = this.url;
    this.url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
    this.audio.src = this.url;
    await new Promise((resolve) => this.audio.addEventListener("loadedmetadata", resolve, { once: true }));
    this.fileRate = rate;
    this.audio.currentTime = this.position / rate;
    this.swapping = false;
    if (old) URL.revokeObjectURL(old);
    if (this.wanted && !this.waitForMix) await this.audio.play();
  }
}
