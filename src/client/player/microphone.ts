import { onBeforeUnmount, ref } from "vue";
import { t } from "../i18n";
import { pitch, SustainedBass, ConcertBleed, FadingNote, playbackLeak, QuietVoice, SoftPartials, VoiceLevel } from "./pitch";

/** Local analysis only. A pending permission request can outlive the page or a second tap. */
export function useMicrophone(context: () => AudioContext | null, playback: () => AnalyserNode | HTMLAudioElement | null, enabled: () => void, disabled: () => void) {
  const active = ref(false), error = ref("");
  let audio: AudioContext | undefined, stream: MediaStream | undefined;
  let bass: SustainedBass | undefined;
  let bleed = new ConcertBleed();
  let partials = new SoftPartials();
  let quiet = new QuietVoice();
  let fade = new FadingNote();
  let level = new VoiceLevel();
  let meter: AnalyserNode | undefined, data: Float32Array<ArrayBuffer>;

  let source: AnalyserNode | HTMLAudioElement | null = null;
  let reference: AnalyserNode | undefined;
  let captured: MediaStream | undefined;
  let track: MediaStreamTrack | undefined;
  let mode = "", retryAt = 0;
  let connected: AudioNode | undefined;
  let history: { time: number; db: Float32Array }[] = [];
  function detach() {
    if (reference) connected?.disconnect(reference);
    connected = undefined;
    track = undefined;
    captured?.getTracks().forEach(track => track.stop());
    captured = undefined;
    retryAt = 0;
    reference = undefined;
    history = [];
  }
  function stop() {
    detach();
    source = null;
    mode = "";
    if (!active.value) return;
    active.value = false;
    document.removeEventListener("visibilitychange", hide);
    window.removeEventListener("pagehide", stop);
    meter = undefined;
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    void audio?.close();
    audio = undefined;
    disabled();
  }
  function hide() { if (document.hidden) stop(); }
  onBeforeUnmount(stop);

  async function toggle() {
    if (active.value) return stop();
    error.value = "";
    active.value = true;
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", stop);
    let request: AudioContext | undefined;
    try {
      void context()?.resume().catch(() => {});
      request = audio = new AudioContext();
      await request.resume();
      if (request !== audio) return;
      const capture = { echoCancellation: true, noiseSuppression: false, autoGainControl: false };
      const input = await navigator.mediaDevices.getUserMedia({ audio: capture });
      if (request !== audio) {
        input.getTracks().forEach(track => track.stop());
        return;
      }
      stream = input;
      const track = input.getAudioTracks()[0]!;
      track.onended = () => {
        if (request === audio) { stop(); error.value = t.value.micEnded; }
      };
      // Prefer cancelling all local playback where advertised. Older browsers
      // expose only boolean cancellation, which is already enabled above.
      const modes: readonly (boolean | string)[] = track.getCapabilities?.().echoCancellation ?? [];
      if (modes.includes("all")) {
        const constraints = { ...capture, echoCancellation: "all" };
        // lib.dom still types this newer mode as a boolean.
        await track.applyConstraints(constraints as unknown as MediaTrackConstraints).catch(() => {});
        if (request !== audio) return;
      }
      meter = audio.createAnalyser();
      meter.smoothingTimeConstant = 0;
      meter.fftSize = audio.sampleRate > 55000 ? 8192 : 4096;
      data = new Float32Array(meter.frequencyBinCount);
      audio.createMediaStreamSource(input).connect(meter);
      reset();
      enabled();
    } catch {
      if (request === audio) { stop(); error.value = t.value.micFailed; }
    }
  }

  function reset() {
    history = [];
    level = new VoiceLevel();
    bleed = new ConcertBleed();
    resetRecovery();
  }
  function resetRecovery() {
    fade = new FadingNote();
    quiet = new QuietVoice();
    partials = new SoftPartials();
    bass = undefined;
  }

  function read(fresh: boolean, written: () => number | null, concert = false) {
    if (!meter || !audio) return null;
    const now = meter.context.currentTime;
    const player = playback();
    const next = !concert ? "normal" :
      !(player instanceof HTMLAudioElement) || player.paused || player.ended ? "paused" :
      player.muted || player.volume === 0 ? "solo" : "concert";
    if (player !== source || mode !== next) {
      detach();
      source = player;
      mode = next;
      reset();
    } else if (fresh) reset();
    if (mode === "paused") return null;
    const required = mode === "concert";
    let step = 0;
    try {
      if (!reference && mode !== "solo" && now >= retryAt) {
        let node: AudioNode | null = player instanceof AnalyserNode ? player : null;
        if (player instanceof HTMLAudioElement && "captureStream" in player) {
          captured = (player as HTMLAudioElement & { captureStream(): MediaStream }).captureStream();
          if (required) track = captured.getAudioTracks()[0];
          node = audio.createMediaStreamSource(captured);
        }
        if (node) {
          reference = node.context.createAnalyser();
          reference.fftSize = node.context.sampleRate > 55000 ? 8192 : 4096;
          reference.smoothingTimeConstant = 0;
          node.connect(reference);
          connected = node;
        }
      }
      if (required) {
        if (!reference) return null;
        if (!track || track !== captured?.getAudioTracks()[0] || track.readyState !== "live" ||
            !track.enabled || track.muted || reference.context.state !== "running") {
          throw new Error("Concert comparison unavailable");
        }
      }
      if (reference) {
        step = reference.context.sampleRate / reference.fftSize;
        const db = new Float32Array(Math.ceil(4200 / step) + 2);
        reference.getFloatFrequencyData(db);
        history.push({ time: now, db });
        while (history[0]!.time < now - .65) history.shift();
      }
    } catch {
      detach();
      reset();
      retryAt = now + 1;
      if (required) return null;
    }
    meter.getFloatFrequencyData(data);
    const bin = meter.context.sampleRate / meter.fftSize;
    const echo = reference ? (hz: number, volume: number, quiet?: boolean, onset?: boolean) =>
      playbackLeak(history, step, now, hz, volume, quiet, onset) : undefined;
    let cached: number | null | undefined;
    const hintForFrame = () => cached === undefined ? (cached = written()) : cached;
    const filteredKey = level.read(data, bin, now, echo, hintForFrame);
    const comparison = required ? bleed.read(data, bin, history.at(-1)!.db, step, now) : null;
    if (comparison?.reject || (filteredKey === null && level.candidate !== null)) {
      resetRecovery();
      return null;
    }

    // All recovery paths must agree with the same filtered quiet measurement.
    let quietKey: number | null | undefined;
    const measure = () => quietKey === undefined
      ? (quietKey = pitch(data, bin, level.quietFloor, echo, hintForFrame)) : quietKey;
    const normal = fade.read(filteredKey, now, level, data, bin, echo, hintForFrame);
    const steady = quiet.read(normal, now, level, data, bin, echo, measure);
    const recovered = partials.read(steady, now, data, bin, history, step, level.quietFloor, measure);
    if (!comparison || !echo) {
      bass = undefined;
      return recovered;
    }
    bass ??= new SustainedBass();
    return bass.read(recovered, now, data, bin, level.quietFloor, history.at(-1)!.db, step, measure, echo);
  }
  return { active, error, toggle, read };
}
