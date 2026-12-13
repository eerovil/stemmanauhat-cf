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
