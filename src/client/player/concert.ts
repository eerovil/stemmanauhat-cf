/**
 * A concert recording as the song's sound (eerovil/eeron-omat-taskit#344). One <audio> element
 * plays the recording's MP3, on every browser (Firefox on Android crackles through Web Audio, see
 * file-player.ts). A recording has its own tempo and its own mix: there is no slowing down and no
 * part to turn up (Eero, 2026-12-05 and 2026-12-06).
 */
export class ConcertPlayer {
  onEnded: () => void = () => {};
  private wanted = false;
  /** The recording position while paused or before it has loaded. */
  private position = 0;
  private readonly audio = new Audio();
  private clock: AudioContext | null = null;

  private constructor(private readonly parts: number) {
    this.audio.preload = "auto";
    this.audio.addEventListener("ended", () => {
      this.wanted = false;
      this.position = this.audio.duration;
      this.onEnded();
    });
    // The phone may pause it by itself (a call, headphones out): it is then paused for the page
    // too, at the place it stopped, so one tap on Soita goes on from there. A pause event that
    // comes after play() has started it again (paused is false then) is an old one.
    this.audio.addEventListener("pause", () => {
      if (!this.audio.paused || this.audio.ended || !this.wanted) return;
      this.position = this.audio.currentTime;
      this.wanted = false;
    });
  }

  /** The recording in `base` (the recording's folder), ready to play from its start. */
  static async create(base: string, parts: number): Promise<ConcertPlayer> {
    const player = new ConcertPlayer(parts);
    const url = base + "audio.mp3";
    await new Promise<void>((resolve, reject) => {
      player.audio.addEventListener("loadedmetadata", () => resolve(), { once: true });
      player.audio.addEventListener("error", () => reject(new Error(`recording: ${url}`)), { once: true });
      player.audio.src = url;
    });
    return player;
  }

  get playing(): boolean { return this.wanted; }
  get running(): boolean { return this.wanted && !this.audio.paused; }
  /** A silent clock of its own, to wake a practice loop on time with the screen off (as file-player.ts). */
  get audioContext(): AudioContext | null { return this.clock; }

  /** No part plays louder than another: it is one recording. */
  levels(): number[] { return new Array<number>(this.parts).fill(0); }
  effectiveLevels(): number[] { return this.levels(); }
  /** The singer's part, the mix modes and the tempo are the piano's: a recording plays as it was sung. */
  setMaster(): void {}
  setOthers(): void {}
  setOwn(): void {}
  setRate(): void {}

  time(): number {
    return this.running ? this.audio.currentTime : this.position;
  }

  /** Must be called straight from the singer's tap, like the other players'. */
  async play(): Promise<void> {
    this.wanted = true;
    try {
      this.clock ??= new AudioContext();
      void this.clock.resume().catch(() => {});
    } catch { /* no Web Audio: a loop then wakes on a timer */ }
    this.moveTo(this.position);
    try {
      await this.audio.play();
    } catch (error) {
      this.wanted = false;
      throw error;
    }
  }

  pause(): void {
    if (this.running) this.position = this.time();
    this.wanted = false;
    this.audio.pause();
  }

  seek(seconds: number): void {
    this.position = Math.max(0, seconds);
    this.moveTo(this.position);
  }

  sounding(): boolean {
    return this.running;
  }

  destroy(): void {
    void this.clock?.close().catch(() => {});
    this.audio.pause();
    this.audio.removeAttribute("src");
  }

  private moveTo(seconds: number): void {
    if (Math.abs(this.audio.currentTime - seconds) > 0.05) this.audio.currentTime = seconds;
  }
}
