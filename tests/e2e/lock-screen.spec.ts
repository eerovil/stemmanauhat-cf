import { expect, type Page, test } from "@playwright/test";
import { choosePartIfAsked, gains, signInAs } from "./helpers";

type Win = { pressMedia: (a: string, d?: object) => void; silentPlays?: number; positions: number[]; stamps: number[]; framed: boolean[] };

/** Keeps the handlers the page gives Media Session, so a test can press the phone's buttons. */
async function instrument(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Win;
    const handlers: Record<string, MediaSessionActionHandler | null> = {};
    w.pressMedia = (action, details = {}) => handlers[action]?.({ action: action as MediaSessionAction, ...details });
    const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    navigator.mediaSession.setActionHandler = (action, handler) => { handlers[action] = handler; set(action, handler); };
    w.positions = [];
    w.stamps = [];
    // Whether each report came from a screen frame (the player's once-a-second report) or from
    // anything else (a seek, a switch), so a test can tell where a report came from.
    w.framed = [];
    let inFrame = false;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => raf((t) => { inFrame = true; try { cb(t); } finally { inFrame = false; } });
    const position = navigator.mediaSession.setPositionState.bind(navigator.mediaSession);
    navigator.mediaSession.setPositionState = (p) => { if (p?.position !== undefined) { w.positions.push(p.position); w.stamps.push(performance.now()); w.framed.push(inFrame); } position(p); };
    // The silent element that makes the page "a page playing media".
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.loop) w.silentPlays = (w.silentPlays ?? 0) + 1;
      return play.call(this);
    };
  });
}

function mediaButtons(page: Page) {
  const press = (action: string, details: object = {}) =>
    page.evaluate(([a, d]) => (window as unknown as Win).pressMedia(a, d), [action, details] as const);
  const state = () => page.evaluate(() => ({
    title: navigator.mediaSession.metadata?.title,
    artist: navigator.mediaSession.metadata?.artist ?? "",
    playback: navigator.mediaSession.playbackState,
    silentPlays: (window as unknown as Win).silentPlays ?? 0,
    positions: (window as unknown as Win).positions,
    stamps: (window as unknown as Win).stamps,
    framed: (window as unknown as Win).framed,
  }));
  return { press, state };
}

/**
 * The phone's lock screen and notification (#148): the song's name, and the
 * phone's play, pause and seek buttons working the player. The buttons are
 * pressed here by calling the handlers the page gave Media Session.
 */
test("the lock screen names the song and its buttons play, pause and seek", async ({ page }) => {
  await instrument(page);
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  const { press, state } = mediaButtons(page);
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

test("the sung parts' voice is credited on the lock screen, and its buttons work while the piano is rebuilt", async ({ page }) => {
  await instrument(page);
  await page.addInitScript(() => localStorage.setItem("stemmanauhat:settings", JSON.stringify({ sound: "sung" })));
  await page.goto("/c/public/laulettu");
  await choosePartIfAsked(page, "Tenori");
  await expect(gains(page)).toHaveAttribute("data-player", "sung");
  const { press, state } = mediaButtons(page);
  await expect.poll(async () => (await state()).artist).toContain("Ääni: REMY");
  await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Soita" }).click();
  await expect.poll(state).toMatchObject({ playback: "playing" });

  // Back to the piano, held up while it loads: the phone's Pause and seek bar still count.
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route("**/score.mid", async (route) => { await held; await route.continue(); });
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Piano" }).click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await press("pause");
  await expect.poll(state).toMatchObject({ playback: "paused" });
  await press("seekto", { seekTime: 4.5 });
  const before = (await state()).positions.length;
  release();
  await expect(gains(page)).toHaveAttribute("data-player", "midi");
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
  await expect(page.locator(".info-meta")).toContainText("Tahti 3 / 4");
  await expect.poll(async () => (await state()).artist).not.toContain("Ääni:");
  // The new piano tells the lock screen where it is, without waiting for a frame.
  expect((await state()).positions.slice(before)).toContain(4.5);
  await page.waitForTimeout(500);
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();

  // Playing on through a rebuild (piano → singing → piano): the lock screen gets the place the
  // new player starts from, and shows it playing. From the start: the test song is 8 seconds long,
  // and must still be playing once the piano takes over.
  await page.getByRole("button", { name: "Soita" }).click();
  await press("seekto", { seekTime: 0 });
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Laulu" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "sung");
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  let release2 = () => {};
  const held2 = new Promise<void>((r) => { release2 = r; });
  await page.unroute("**/score.mid");
  await page.route("**/score.mid", async (route) => { await held2; await route.continue(); });
  await press("seekto", { seekTime: 0 });
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Piano" }).click();
  // Far enough in that a piano starting over from 0 would be caught.
  const progress = () => page.evaluate(() => Number(document.querySelector<HTMLInputElement>("input.progress")!.value));
  await expect.poll(progress).toBeGreaterThanOrEqual(1.5);
  // The singing plays on until the piano is ready (#172): where it is now, by its own clock (the
  // progress bar, in tenths) and when, so the place it stops at can be worked out.
  const sung = await page.evaluate(() => ({
    t: Number(document.querySelector<HTMLInputElement>("input.progress")!.value), at: performance.now(),
  }));
  const at = (await state()).positions.length;
  release2();
  await expect(gains(page)).toHaveAttribute("data-player", "midi");
  // The switch's own reports, leaving out the screen frames' ones: the place the old player
  // stopped at (setSound's `showPosition(handoff.t)`), then takeOver's: the rate (which may give the
  // new piano's not yet moved clock), the seek to where it starts, and last `playing(…, t)`.
  const switched = async () => {
    const { positions, stamps, framed } = await state();
    return positions.map((p, i) => ({ p, at: stamps[i]!, framed: framed[i] })).slice(at).filter((r) => !r.framed);
  };
  await expect.poll(async () => (await switched()).length).toBe(4);
  const [stop, , seekTo, play] = await switched();
  // The singing played on at full tempo from `sung.t`, so it stopped between there and where it
  // had got to by the switch; the new piano starts from that same place.
  expect(stop!.p).toBeGreaterThanOrEqual(sung.t - 0.3);
  expect(stop!.p).toBeLessThanOrEqual(sung.t + (stop!.at - sung.at) / 1000 + 0.3);
  expect(seekTo!.p).toBeCloseTo(stop!.p, 2);
  expect(play!.p).toBeCloseTo(stop!.p, 2);
  await expect.poll(state).toMatchObject({ playback: "playing" });
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
});
