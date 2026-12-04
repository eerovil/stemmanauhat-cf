import { expect, test } from "@playwright/test";
import { choosePartIfAsked, signInAs } from "./helpers";

/**
 * The phone's lock screen and notification (#148): the song's name, and the
 * phone's play, pause and seek buttons working the player. The buttons are
 * pressed here by calling the handlers the page gave Media Session.
 */
test("the lock screen names the song and its buttons play, pause and seek", async ({ page }) => {
  await page.addInitScript(() => {
    const handlers: Record<string, MediaSessionActionHandler | null> = {};
    (window as unknown as { pressMedia: (a: string, d?: object) => void }).pressMedia =
      (action, details = {}) => handlers[action]?.({ action: action as MediaSessionAction, ...details });
    const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    navigator.mediaSession.setActionHandler = (action, handler) => { handlers[action] = handler; set(action, handler); };
    // The silent element that makes the page "a page playing media".
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.loop) (window as unknown as { silentPlays: number }).silentPlays =
        ((window as unknown as { silentPlays?: number }).silentPlays ?? 0) + 1;
      return play.call(this);
    };
  });
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  const press = (action: string, details: object = {}) =>
    page.evaluate(([a, d]) => (window as unknown as { pressMedia: (a: string, d: object) => void }).pressMedia(a, d),
      [action, details] as const);
  const state = () => page.evaluate(() => ({
    title: navigator.mediaSession.metadata?.title,
    artist: navigator.mediaSession.metadata?.artist,
    playback: navigator.mediaSession.playbackState,
    silentPlays: (window as unknown as { silentPlays?: number }).silentPlays ?? 0,
  }));

  await expect.poll(state).toMatchObject({
    title: "Kokeilulaulu", artist: "säv. Aino Esimerkki · san. Eino Runoniekka · sov. Sulo Sovittaja",
  });
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  await expect.poll(state).toMatchObject({ playback: "playing", silentPlays: 1 });

  await press("pause");
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
  await expect.poll(state).toMatchObject({ playback: "paused" });
  await press("seekto", { seekTime: 4.5 });
  await expect(page.locator(".info-meta")).toContainText("Tahti 3 / 4");
  await press("seekbackward", { seekOffset: 2 });
  await expect(page.locator(".info-meta")).toContainText("Tahti 2 / 4");
  await press("play");
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  await expect.poll(state).toMatchObject({ playback: "playing" });
  // The song plays on from the place the phone chose.
  await expect(page.getByTestId("time")).not.toHaveText(/0:0[0-1]/, { timeout: 10_000 });
});
