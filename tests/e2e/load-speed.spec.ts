import { expect, test } from "@playwright/test";
import { choosePartIfAsked, playAndSeeCursorMove, shownScore, signInAs } from "./helpers";

// The page asks for its song at once, not after `/api/me` has answered (#187): the two used to
// wait on each other, and each took up to three seconds on the live site.
test("the player asks for the song without waiting for /api/me", async ({ page }) => {
  await signInAs(page, "/c/jm", "laulaja@example.com");
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/me", async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  const songAsked = page.waitForRequest("**/api/songs/jm/kokeilu");
  await page.goto("/c/jm/kokeilu");
  await songAsked; // while /api/me is still held
  release();
  await choosePartIfAsked(page, "Tenori");
  await expect(page.locator(".info-title")).toHaveText("Kokeilulaulu");
});

// One query reads every choir for `/api/me` now: the answer still lists only the visitor's own.
test("/api/me lists a member's own choir and the open one, nothing else", async ({ page }) => {
  await signInAs(page, "/c/jm", "laulaja@example.com");
  const me = await page.evaluate(async () => (await fetch("/api/me")).json() as Promise<{
    choirs: { id: string; public: boolean }[]; admin: boolean; joinable: string[];
  }>);
  expect(me.admin).toBe(false);
  expect(me.joinable).toEqual([]);
  expect(me.choirs.map((c) => c.id)).toContain("jm");
  expect(me.choirs.filter((c) => !c.public).map((c) => c.id)).toEqual(["jm"]);
});

// The score shows before the piano is in (#187): its sound file is 15 MB, and on a slow phone link the
// page sat with a blank score for 40 seconds. Play waits for the piano, and the dock says it is loading.
test("the score shows while the piano is still loading", async ({ page }) => {
  await signInAs(page, "/c/jm", "laulaja@example.com");
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/sound/piano-1.sf3", async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await page.goto("/c/jm/kokeilu");
  await choosePartIfAsked(page, "Tenori");
  await expect(shownScore(page)).toBeVisible();
  await expect(page.getByTestId("sound-loading")).toHaveText("Ladataan pianoa…");
  await expect(page.getByRole("button", { name: "Soita" })).toBeDisabled();
  // Settings set the piano: a change made now would be lost when it comes in.
  await expect(page.locator(".dock .settings")).toBeDisabled();
  await expect(page.locator(".dock .progress")).toBeDisabled();
  release();
  await expect(page.getByTestId("sound-loading")).toHaveCount(0);
  await expect(page.locator(".dock .settings")).toBeEnabled();
  await playAndSeeCursorMove(page);
});

// A piano that fails after the score is up shows the error and its retry, and stops moving the score
// (#192 review): no frames go on drawing a score the page no longer shows.
test("a piano that fails after the score is up shows the error and stops the score's frames", async ({ page }) => {
  await signInAs(page, "/c/jm", "laulaja@example.com");
  await page.addInitScript(() => {
    const w = window as unknown as { frames_: number };
    w.frames_ = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => { w.frames_++; return raf(cb); };
  });
  let fail!: () => void;
  const failed = new Promise<void>((resolve) => { fail = resolve; });
  await page.route("**/sound/piano-1.sf3", async (route) => { await failed; await route.abort(); });
  await page.goto("/c/jm/kokeilu");
  await choosePartIfAsked(page, "Tenori");
  await expect(shownScore(page)).toBeVisible();
  fail();
  await expect(page.getByRole("alert")).toContainText("Kappaleen lataus epäonnistui:");
  await expect(page.getByRole("button", { name: "Yritä uudelleen" })).toBeVisible();
  const frames = () => page.evaluate(() => (window as unknown as { frames_: number }).frames_);
  const before = await frames();
  await page.waitForTimeout(500);
  expect(await frames()).toBe(before);
});

// The front page was left with only its title when /api/me failed (#187): now it says so and offers a retry.
test("the front page says when it did not load, and loads on a retry", async ({ page }) => {
  let fail = true;
  await page.route("**/api/me", (route) => (fail ? route.abort() : route.continue()));
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Sivun lataus epäonnistui.");
  fail = false;
  await page.getByRole("button", { name: "Yritä uudelleen" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByTestId("home-loading")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Kirjaudu Google-tilillä" })).toBeVisible();
});
