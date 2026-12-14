import { expect, test, type Page } from "@playwright/test";
import { choosePartIfAsked, gains } from "./helpers";

async function open(page: Page) {
  await page.goto("/c/public/laulettu");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  await page.locator("button.settings").click();
  await expect(page.locator("button.mic")).toBeHidden();
  await page.locator("details.advanced summary").click();
  await expect(page.locator("button.mic")).toHaveAttribute("aria-pressed", "false");
}

for (const sound of ["midi", "sung"]) {
  test(sound + " previews on mic activation, then follows play, pause and seek", async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async options => {
        if (!(options?.audio as MediaTrackConstraints)?.echoCancellation) throw new Error();
        const audio = new AudioContext();
        const output = audio.createMediaStreamDestination();
        const tone = audio.createOscillator();
        tone.frequency.value = 196;
        tone.connect(output);
        tone.start();
        await audio.resume();
        Object.defineProperty(window, "testTrack", { value: output.stream.getAudioTracks()[0] });
        return output.stream;
      };
    });
    await open(page);
    if (sound === "sung") await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Laulu" }).click();
    await expect(gains(page)).toHaveAttribute("data-player", sound);
    const track = () => page.evaluate(() => (window as Window & { testTrack?: MediaStreamTrack }).testTrack?.readyState);
    expect(await track()).toBeUndefined();
    const play = page.locator("button.play");
    const progress = page.locator("input.progress");
    await page.locator("button.mic").click();
    await expect(play).toHaveAttribute("data-sounding", "1");
    await page.locator("button.settings").click();
    await expect(play).toHaveAttribute("data-sounding", "0");
    await expect(progress).toHaveValue("0");
    await play.click();
    await expect(page.locator(".pitch-trace path").first()).toHaveAttribute("d", /L/);
    await play.click();
    await expect(page.locator(".pitch-trace circle")).toHaveAttribute("visibility", "hidden");
    await progress.fill("3");
    await expect(progress).toHaveValue("3");
    await play.click();
    await expect(page.locator(".pitch-trace circle")).toHaveAttribute("visibility", "visible");
    await expect.poll(async () => Number(await progress.inputValue())).toBeGreaterThan(3.2);
    expect(await track()).toBe("live");
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    expect(await track()).toBe("ended");
  });
}

test("permission denial leaves playback available and a cancelled request releases a late stream", async ({ page }) => {
  await page.addInitScript(() => {
    let first = true;
    navigator.mediaDevices.getUserMedia = async () => {
      if (first) { first = false; throw new Error(); }
      const stream = new AudioContext().createMediaStreamDestination().stream;
      return new Promise(resolve => {
        document.body.dataset.pending = "yes";
        window.addEventListener("grant", () => {
          resolve(stream);
          window.setTimeout(() => { document.body.dataset.track = stream.getTracks()[0]!.readyState; }, 0);
        });
      });
    };
  });
  await open(page);
  const mic = page.locator("button.mic");
  await mic.click();
  await expect(page.locator(".advanced [role=alert]")).toBeVisible();
  await expect(mic).toHaveAttribute("aria-pressed", "false");
  await mic.click();
  await expect(page.locator("body")).toHaveAttribute("data-pending", "yes");
  await mic.click();
  await page.evaluate(() => window.dispatchEvent(new Event("grant")));
  await expect(page.locator("body")).toHaveAttribute("data-track", "ended");
  await page.locator("button.settings").click();
  await page.locator("button.play").click();
  await expect(page.locator("button.play")).toHaveAttribute("data-sounding", "1");
});

test("390px phone keeps the newest mic request live through playback and resets on reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    let count = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      const id = ++count;
      const audio = new AudioContext();
      const output = audio.createMediaStreamDestination();
      const tone = audio.createOscillator();
      tone.frequency.value = 196;
      tone.connect(output);
      tone.start();
      await audio.resume();
      const track = output.stream.getAudioTracks()[0]!;
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); document.body.dataset["ended" + id] = track.readyState; };
      document.body.dataset.request = String(id);
      if (id === 1) await new Promise(resolve => window.addEventListener("grant", resolve, { once: true }));
      window.addEventListener("higher", () => { tone.frequency.value = 247; });
      return output.stream;
    };
  });
  await open(page);
  const mic = page.locator("button.mic");
  const play = page.locator("button.play");
  const progress = page.locator("input.progress");
  const head = page.locator(".pitch-trace circle");
  const body = page.locator("body");
  await mic.click();
  await expect(body).toHaveAttribute("data-request", "1");
  await mic.click();
  await play.click();
  await expect.poll(async () => Number(await progress.inputValue())).toBeGreaterThan(.3);
  await mic.click();
  await expect(body).toHaveAttribute("data-request", "2");
  await page.evaluate(() => window.dispatchEvent(new Event("grant")));
  await expect(body).toHaveAttribute("data-ended1", "ended");
  await expect(head).toHaveAttribute("visibility", "visible");
  const before = Number(await head.getAttribute("cy"));
  const dir = process.env.SCREENSHOTS_DIR;
  if (dir) await page.screenshot({ path: dir + "/mic-settings.png", scale: "css" });
  await page.locator("button.settings").click();
  await page.evaluate(() => window.dispatchEvent(new Event("higher")));
  await expect.poll(async () => Number(await head.getAttribute("cy"))).toBeLessThan(before - 2);
  await expect.poll(async () => Number(await progress.inputValue())).toBeGreaterThan(1.7);
  if (dir) await page.screenshot({ path: dir + "/mic-line.png", scale: "css" });
  await page.locator("button.settings").click();
  await page.locator("details.advanced summary").click();
  await mic.click();
  await expect(body).toHaveAttribute("data-ended2", "ended");
  await page.reload();
  await choosePartIfAsked(page, "Tenori");
  await expect(play).toBeEnabled();
  await expect(page.locator(".pitch-trace path")).toHaveCount(0);
  await expect(body).not.toHaveAttribute("data-request", /.+/);
  await page.locator("button.settings").click();
  await page.locator("details.advanced summary").click();
  await expect(mic).toHaveAttribute("aria-pressed", "false");
});

test.describe("Firefox on Android with a moving score", () => {
  test.use({ userAgent: "Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0",
    viewport: { width: 390, height: 844 } });

  test("the sung line moves with the notes and returns to the page in Oma", async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const audio = new AudioContext();
        const output = audio.createMediaStreamDestination();
        const tone = audio.createOscillator();
        tone.frequency.value = 196;
        tone.connect(output);
        tone.start();
        await audio.resume();
        return output.stream;
      };
    });
    await open(page);
    const play = page.locator("button.play");
    await play.click();
    await expect(play).toHaveAttribute("data-sounding", "1");
    await page.locator("button.mic").click();
    await page.locator("button.settings").click();
    await expect(page.locator(".pitch-trace path").first()).toHaveAttribute("d", /L/);
    // Compare the same point on the trace to the first score tile as both slide left.
    const positions = () => page.evaluate(() => {
      const tile = document.querySelector(".score-pieces .piece")!.getBoundingClientRect();
      const svg = document.querySelector(".pitch-trace")!.getBoundingClientRect();
      return { x: tile.x, delta: svg.x - tile.x };
    });
    const start = await positions();
    await expect.poll(async () => (await positions()).x).toBeLessThan(start.x - 40);
    expect(Math.abs((await positions()).delta - start.delta)).toBeLessThan(2);
    await play.click();
    await page.locator("button.settings").click();
    const staves = page.getByRole("group", { name: "Viivastot" });
    await staves.getByRole("button", { name: "Oma" }).click();
    await expect(page.locator(".score-wrap > .pitch-trace path").first()).toHaveAttribute("d", /L/);
    await staves.getByRole("button", { name: "Kaikki" }).click();
    await expect(page.locator(".movers > .pitch-trace path").first()).toHaveAttribute("d", /L/);
  });
});

test("the louder of two simultaneous tones drives the line with local playback cancellation", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async options => {
      const constraints = options?.audio as MediaTrackConstraints;
      if (constraints?.echoCancellation !== true || constraints.noiseSuppression !== false || constraints.autoGainControl) throw Error();
      const audio = new AudioContext();
      const output = audio.createMediaStreamDestination();
      const add = (frequency: number, volume: number) => {
        const tone = audio.createOscillator(), gain = audio.createGain();
        tone.frequency.value = frequency;
        gain.gain.value = volume;
        tone.connect(gain).connect(output);
        tone.start();
        return gain.gain;
      };
      const low = add(196, .2), high = add(294, 0);
      window.addEventListener("piano", () => { high.value = .1; });
      window.addEventListener("swap", () => { high.value = .2; low.value = .1; });
      window.addEventListener("rest", () => { high.value = 0; low.value = .007; });
      await audio.resume();
      const track = output.stream.getAudioTracks()[0]!;
      Object.defineProperty(track, "getCapabilities", { value: () => ({ echoCancellation: [false, true, "all"] }) });
      track.applyConstraints = async value => {
        document.body.dataset.cancel = String(value?.echoCancellation);
        // Even a device that advertises the mode can fail to apply it.
        throw new DOMException("Unsupported");
      };
      return output.stream;
    };
  });
  await open(page);
  await page.locator("button.play").click();
  await page.locator("button.mic").click();
  await expect(page.locator("body")).toHaveAttribute("data-cancel", "all");
  await page.locator("button.settings").click();
  const head = page.locator(".pitch-trace circle");
  await expect(head).toHaveAttribute("visibility", "visible");
  const y = Number(await head.getAttribute("cy"));
  const x = Number(await head.getAttribute("cx"));
  await page.evaluate(() => window.dispatchEvent(new Event("piano")));
  await expect.poll(async () => Number(await head.getAttribute("cx"))).toBeGreaterThan(x + 16);
  expect(Math.abs(Number(await head.getAttribute("cy")) - y)).toBeLessThan(1);
  await page.evaluate(() => window.dispatchEvent(new Event("swap")));
  await expect.poll(async () => Number(await head.getAttribute("cy"))).toBeLessThan(y - 5);
  await page.evaluate(() => window.dispatchEvent(new Event("rest")));
  await expect(head).toHaveAttribute("visibility", "hidden", { timeout: 1000 });
});

for (const missing of [false, true]) test(missing
  ? "concert playback advances without capture and the line resumes on retry"
  : "concert leakage stays hidden until a louder singer joins on the same note", async ({ page }) => {
  await page.addInitScript(missing => {
    let unavailable = missing;
    window.addEventListener("restore", () => { unavailable = false; });
    const audio = new AudioContext();
    const tone = audio.createOscillator(), gain = audio.createGain();
    const backing = audio.createMediaStreamDestination(), input = audio.createMediaStreamDestination();
    tone.frequency.value = 196;
    tone.connect(backing);
    gain.gain.value = missing ? .4 : .04;
    tone.connect(gain).connect(input);
    tone.start();
    Object.defineProperty(HTMLMediaElement.prototype, "captureStream", { value() {
      if (unavailable) {
        document.body.dataset.reference = "missing";
        throw new Error("capture unavailable");
      }
      document.body.dataset.reference = "live";
      return backing.stream;
    } });
    navigator.mediaDevices.getUserMedia = async () => {
      await audio.resume();
      return input.stream;
    };
    window.addEventListener("sing", () => { gain.gain.value = .4; });
    window.addEventListener("check", () => {
      document.body.dataset.reference = backing.stream.getAudioTracks()[0]!.readyState;
    });
  }, missing);
  await page.goto("/c/public/kokeilu");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  const settings = page.locator("button.settings");
  await settings.click();
  await page.getByRole("button", { name: "Konsertti", exact: true }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await page.locator("details.advanced summary").click();
  await page.locator("button.mic").click();
  await settings.click();
  await page.locator("button.play").click();
  await expect(page.locator("body")).toHaveAttribute("data-reference", missing ? "missing" : "live");
  await expect.poll(async () => Number(await page.locator("input.progress").inputValue())).toBeGreaterThan(1.5);
  const head = page.locator(".pitch-trace circle");
  await expect(head).toHaveAttribute("visibility", "hidden");
  await page.evaluate(event => window.dispatchEvent(new Event(event)), missing ? "restore" : "sing");
  await expect(head).toHaveAttribute("visibility", "visible");
  await page.evaluate(() => {
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("check"));
  });
  await expect(page.locator("body")).toHaveAttribute("data-reference", "ended");
});

test("a missing hint file leaves the live microphone working and is requested only once on activation", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const output = audio.createMediaStreamDestination();
      const tone = audio.createOscillator();
      tone.frequency.value = 196;
      tone.connect(output);
      tone.start();
      await audio.resume();
      return output.stream;
    };
  });
  await open(page);
  await expect(gains(page)).toHaveAttribute("data-player", "midi");
  let loads = 0;
  await page.route("**/score.mid*", route => {
    loads++;
    return route.fulfill({ status: 404 });
  });
  await page.locator("button.play").click();
  const mic = page.locator("button.mic");
  expect(loads).toBe(0);
  await mic.click();
  await expect.poll(() => loads).toBe(1);
  const head = page.locator(".pitch-trace circle");
  await expect(head).toHaveAttribute("visibility", "visible");
  await mic.click();
  await expect(head).toHaveAttribute("visibility", "hidden");
  await mic.click();
  await expect(head).toHaveAttribute("visibility", "visible");
  expect(loads).toBe(1);
});

test("the written tenor breaks a fifth tie but a clear higher note still moves the line", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const output = audio.createMediaStreamDestination();
      const low = audio.createGain();
      low.connect(output);
      for (const [hz, volume] of [[330, .22], [495, .4], [660, .16]] as const) {
        const tone = audio.createOscillator(), gain = audio.createGain();
        tone.frequency.value = hz;
        gain.gain.value = volume;
        tone.connect(gain).connect(hz === 495 ? output : low);
        tone.start();
      }
      window.addEventListener("clear-note", () => { low.gain.value = 0; });
      await audio.resume();
      return output.stream;
    };
  });
  await open(page);
  await page.locator("button.play").click();
  await page.locator("button.mic").click();
  await page.locator("button.settings").click();
  const head = page.locator(".pitch-trace circle");
  await expect(head).toHaveAttribute("visibility", "visible");
  const y = Number(await head.getAttribute("cy"));
  await page.evaluate(() => window.dispatchEvent(new Event("clear-note")));
  await expect.poll(async () => Number(await head.getAttribute("cy"))).toBeLessThan(y - 5);
});
