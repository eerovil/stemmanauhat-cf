import { onBeforeUnmount, ref } from "vue";
import { t } from "../i18n";
import { pitch } from "./pitch";

/** Local analysis only. A pending permission request can outlive the page or a second tap. */
export function useMicrophone(context: () => AudioContext | null, enabled: () => void, disabled: () => void) {
  const active = ref(false), error = ref("");
  let audio: AudioContext | undefined, stream: MediaStream | undefined;
  let meter: AnalyserNode | undefined, data: Float32Array<ArrayBuffer>;

  function stop() {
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
      const input = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
      });
      if (request !== audio) {
        input.getTracks().forEach(track => track.stop());
        return;
      }
      stream = input;
      input.getAudioTracks()[0]!.onended = () => {
        if (request === audio) { stop(); error.value = t.value.micEnded; }
      };
      meter = audio.createAnalyser();
      meter.fftSize = audio.sampleRate > 55000 ? 4096 : 2048;
      data = new Float32Array(meter.fftSize);
      audio.createMediaStreamSource(input).connect(meter);
      enabled();
    } catch {
      if (request === audio) { stop(); error.value = t.value.micFailed; }
    }
  }

  function read() {
    if (!meter) return null;
    meter.getFloatTimeDomainData(data);
    return pitch(data, meter.context.sampleRate);
  }
  return { active, error, toggle, read };
}
