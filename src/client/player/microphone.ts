import { onBeforeUnmount, ref } from "vue";
import { t } from "../i18n";
import { VoiceLevel } from "./pitch";

/** Local analysis only. A pending permission request can outlive the page or a second tap. */
export function useMicrophone(context: () => AudioContext | null, playback: () => AnalyserNode | HTMLAudioElement | null, enabled: () => void, disabled: () => void) {
  const active = ref(false), error = ref("");
  let audio: AudioContext | undefined, stream: MediaStream | undefined;
  let level: VoiceLevel;
  let meter: AnalyserNode | undefined, data: Float32Array<ArrayBuffer>;

  let source: AnalyserNode | HTMLAudioElement | null = null;
  let reference: AnalyserNode | undefined;
  let captured: MediaStream | undefined;
  let history: { time: number; db: Float32Array }[] = [];
  function detach() {
    if (source instanceof AnalyserNode && reference) source.disconnect(reference);
    captured?.getTracks().forEach(track => track.stop());
    captured = undefined;
    source = null;
    reference = undefined;
    history = [];
  }
  function stop() {
    detach();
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
      const capture = { echoCancellation: true, noiseSuppression: true, autoGainControl: false };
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
      level = new VoiceLevel();
      meter = audio.createAnalyser();
      meter.smoothingTimeConstant = 0;
      meter.fftSize = audio.sampleRate > 55000 ? 8192 : 4096;
      data = new Float32Array(meter.frequencyBinCount);
      audio.createMediaStreamSource(input).connect(meter);
      enabled();
    } catch {
      if (request === audio) { stop(); error.value = t.value.micFailed; }
    }
  }

  function read(fresh: boolean, written: () => number | null) {
    if (!meter) return null;
    if (fresh) level = new VoiceLevel();
    meter.getFloatFrequencyData(data);
    const now = meter.context.currentTime;
    const player = playback();
    if (player !== source && audio) {
      detach();
      source = player;
      try {
        let node: AudioNode | null = player instanceof AnalyserNode ? player : null;
        if (player instanceof HTMLAudioElement && "captureStream" in player) {
          captured = (player as HTMLAudioElement & { captureStream(): MediaStream }).captureStream();
          node = audio.createMediaStreamSource(captured);
        }
        if (node) {
          reference = node.context.createAnalyser();
          reference.fftSize = node.context.sampleRate > 55000 ? 8192 : 4096;
          reference.smoothingTimeConstant = 0;
          node.connect(reference);
        }
      } catch { reference = undefined; }
    }
    const bin = meter.context.sampleRate / meter.fftSize;
    if (!reference) return level.read(data, bin, now, undefined, written);
    const step = reference.context.sampleRate / reference.fftSize;
    const db = new Float32Array(Math.ceil(4200 / step) + 2);
    reference.getFloatFrequencyData(db);
    history.push({ time: now, db });
    while (history[0]!.time < now - .65) history.shift();
    return level.read(data, bin, now, (hz, volume) => {
      const i = Math.round(hz / step);
      return history.some(({ db }) => volume < Math.max(db[i-1]!, db[i]!, db[i+1]!) - 18);
    }, written);
  }
  return { active, error, toggle, read };
}
