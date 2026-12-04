/**
 * Playing on with the screen off, and the phone's own controls (#148).
 *
 * The songs play through Web Audio (the synth or the sung parts), which keeps
 * playing with the screen off on Android Chrome (tested 2026-12-04). Safari
 * keeps it playing on an iPhone whose page holds a playback audio session
 * (session.ts), going by WebKit's fix in iOS 17.5; not yet tried on one. Neither
 * browser shows a page's Web Audio on the lock screen or in the notification
 * shade, though: they show only a playing media element. So while the song
 * plays a silent looping <audio> plays beside it. It carries no music (the
 * one-clock rule in AGENTS.md stands: the song never plays through an element);
 * it makes the page "a page playing media", which gives the lock-screen
 * controls, and is meant to keep the audio session alive with the screen locked
 * on iPhones before Safari 17.5 (not yet tried on an iPhone, nor in the
 * installed app).
 *
 * Media Session then names the song and turns the phone's play, pause and seek
 * buttons into the player's own.
 */

export interface LockScreenSong {
  title: string;
  /** The composer and others, as the player shows them. */
  credits: string;
  /** The site's name, shown where a music app shows the album. */
  site: string;
}

export interface LockScreenControls {
  play: () => void;
  pause: () => void;
  /** Seconds into the song. */
  seek: (seconds: number) => void;
  time: () => number;
}

/** Chrome shows media controls only for media at least 5 seconds long. */
const SILENCE_SECONDS = 6;
const SILENCE_RATE = 8000;
/** How far the phone's skip buttons move. */
export const SKIP_SECONDS = 10;

/** A WAV file of silence: 8-bit mono, whose middle value 128 is silence. */
export function silentWav(seconds = SILENCE_SECONDS, rate = SILENCE_RATE): Blob {
  const samples = seconds * rate;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i); };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true); // bytes per second
  view.setUint16(32, 1, true); // bytes per sample
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  return new Blob([bytes], { type: "audio/wav" });
}

type Nav = Navigator & { mediaSession?: MediaSession };

export class LockScreen {
  private audio: HTMLAudioElement | null = null;
  private url: string | null = null;
  private duration = 0;
  private rate = 1;

  constructor(private readonly controls: LockScreenControls, private readonly nav: Nav = navigator) {
    const session = nav.mediaSession;
    if (!session) return;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => controls.play()],
      ["pause", () => controls.pause()],
      ["stop", () => controls.pause()],
      ["seekbackward", (d) => this.seek(controls.time() - (d.seekOffset ?? SKIP_SECONDS))],
      ["seekforward", (d) => this.seek(controls.time() + (d.seekOffset ?? SKIP_SECONDS))],
      ["seekto", (d) => { if (d.seekTime !== undefined) this.seek(d.seekTime); }],
    ];
    for (const [action, handler] of handlers) {
      try { session.setActionHandler(action, handler); } catch { /* this browser has no such button */ }
    }
  }

  /** The song the phone shows, and its length for the lock screen's progress bar. */
  setSong(song: LockScreenSong, duration: number): void {
    this.duration = duration;
    const session = this.nav.mediaSession;
    if (!session || typeof MediaMetadata === "undefined") return;
    session.metadata = new MediaMetadata({
      title: song.title,
      artist: song.credits,
      album: song.site,
      artwork: [{ src: "/icon-512.png", sizes: "512x512", type: "image/png" }],
    });
  }

  setRate(rate: number): void {
    this.rate = rate;
    this.showPosition();
  }

  /**
   * Called as the song starts and stops. Starting is called from the singer's
   * tap too: an iPhone lets a media element start only from one.
   */
  playing(on: boolean, at?: number): void {
    const session = this.nav.mediaSession;
    if (session) session.playbackState = on ? "playing" : "paused";
    if (on) {
      if (!this.audio) {
        this.url = URL.createObjectURL(silentWav());
        this.audio = new Audio(this.url);
        this.audio.loop = true;
      }
      // Refused without a tap or in a test browser: the song plays on regardless.
      if (this.audio.paused) this.audio.play().catch(() => {});
    } else if (this.audio && !this.audio.paused) {
      this.audio.pause();
    }
    this.showPosition(at);
  }

  /** Where the song is, for the lock screen's progress bar; the phone moves it on by itself. */
  showPosition(at = this.controls.time()): void {
    const session = this.nav.mediaSession;
    if (!session?.setPositionState || !(this.duration > 0)) return;
    try {
      const position = Math.min(this.duration, Math.max(0, at));
      session.setPositionState({ duration: this.duration, playbackRate: this.rate, position });
    } catch { /* an older browser's stricter checks: no progress bar */ }
  }

  destroy(): void {
    this.audio?.pause();
    this.audio = null;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    const session = this.nav.mediaSession;
    if (!session) return;
    session.metadata = null;
    session.playbackState = "none";
    for (const action of ["play", "pause", "stop", "seekbackward", "seekforward", "seekto"] as MediaSessionAction[]) {
      try { session.setActionHandler(action, null); } catch { /* not supported */ }
    }
  }

  private seek(seconds: number): void {
    const to = Math.min(Math.max(0, seconds), this.duration || seconds);
    this.controls.seek(to);
    // The player may report the old place for a moment after a seek (midi.ts).
    this.showPosition(to);
  }
}
