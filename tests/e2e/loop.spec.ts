import { expect, test, type Page } from "@playwright/test";
import { choosePartIfAsked, signInAs } from "./helpers";

/** The bars the cursor shows over `ms` of playing, in order, each change once (0-based). */
async function barsPlayed(page: Page, ms: number): Promise<number[]> {
  return page.evaluate((wait) => new Promise<number[]>((resolve) => {
    const cursor = document.querySelector<HTMLElement>("[data-testid=cursor]")!;
    const seen = [Number(cursor.dataset.measure)];
    const watcher = new MutationObserver(() => {
      const bar = Number(cursor.dataset.measure);
      if (bar !== seen[seen.length - 1]) seen.push(bar);
    });
    watcher.observe(cursor, { attributes: true, attributeFilter: ["data-measure"] });
    setTimeout(() => { watcher.disconnect(); resolve(seen); }, wait);
  }), ms);
}

test("a singer loops two bars of a song, the loop is remembered, and turning it off plays on (#147)", async ({ page }) => {
  // Kokeilulaulu: four bars of 2 s.
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();

  await page.getByRole("button", { name: "Säädöt" }).click();
  const loop = page.getByRole("group", { name: "Kertaus" });
  await expect(loop.getByRole("button", { name: "Pois" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "Alku" })).toHaveCount(0);
  await loop.getByRole("button", { name: "Päällä" }).click();
  // Four bars from where the music is: here the whole song.
  await expect(page.getByTestId("loop-from")).toHaveText("Tahti 1");
  await expect(page.getByTestId("loop-to")).toHaveText("Tahti 4");
  const end = page.getByRole("group", { name: "Loppu" });
  await end.getByRole("button", { name: "Tahti aiemmin" }).click();
  await end.getByRole("button", { name: "Tahti aiemmin" }).click();
  await expect(page.getByTestId("loop-to")).toHaveText("Tahti 2");
  await expect(page.getByTestId("loop-tag")).toHaveText("1–2");
  await expect(page.getByTestId("loop-band")).toBeVisible();
  await page.locator(".backdrop").click({ position: { x: 100, y: 100 } });

  // Played from outside the loop, the music starts at the loop and never leaves its two bars.
  await page.locator("input.progress").fill("6.5");
  await expect(page.locator(".info-meta")).toContainText("Tahti 4 / 4");
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", /^[01]$/);
  const looped = await barsPlayed(page, 6_000);
  expect(new Set(looped)).toEqual(new Set([0, 1]));
  // Back from the second bar to the first at least twice in 6 s of a 4 s loop.
  expect(looped.filter((bar, i) => bar === 0 && looped[i - 1] === 1).length).toBeGreaterThanOrEqual(1);
  await page.getByRole("button", { name: "Tauko" }).click();

  // The song opens with the loop off; turning it on brings back the same bars.
  await page.reload();
  await expect(page.getByTestId("loop-tag")).toHaveCount(0);
  await page.getByRole("button", { name: "Säädöt" }).click();
  await expect(page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Pois" }))
    .toHaveAttribute("aria-pressed", "true");
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  await expect(page.getByTestId("loop-from")).toHaveText("Tahti 1");
  await expect(page.getByTestId("loop-to")).toHaveText("Tahti 2");

  // Off: the music plays past the loop's end.
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Pois" }).click();
  await expect(page.getByTestId("loop-tag")).toHaveCount(0);
  await page.locator(".backdrop").click({ position: { x: 100, y: 100 } });
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", "2", { timeout: 10_000 });
});

/** Loops bars 1–2 of a four-bar song of 2 s bars, plays with no frames drawn for 6.5 s, and sees it still looping. */
async function loopsWithScreenOff(page: Page) {
  await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  const end = page.getByRole("group", { name: "Loppu" });
  await end.getByRole("button", { name: "Tahti aiemmin" }).click();
  await end.getByRole("button", { name: "Tahti aiemmin" }).click();
  await expect(page.getByTestId("loop-tag")).toHaveText("1–2");
  await page.locator(".backdrop").click({ position: { x: 100, y: 100 } });

  // A phone with its screen off draws no frames: the page's frame callbacks wait until it is back on.
  await page.evaluate(() => {
    const original = window.requestAnimationFrame.bind(window);
    const waiting: FrameRequestCallback[] = [];
    let off = true;
    window.requestAnimationFrame = (callback) => { if (off) { waiting.push(callback); return 0; } return original(callback); };
    (window as unknown as { screenOn: () => void }).screenOn = () => { off = false; waiting.splice(0).forEach((c) => original(c)); };
  });
  await page.getByRole("button", { name: "Soita" }).click();
  // Without the loop the 8 s song would now be in its fourth bar, and ended a second later.
  await page.waitForTimeout(6_500);
  await page.evaluate(() => (window as unknown as { screenOn: () => void }).screenOn());
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", /^[01]$/);
  expect(new Set(await barsPlayed(page, 3_000))).toEqual(new Set([0, 1]));
}

test("the loop starts over with the screen off, when the page draws no frames (#148)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await loopsWithScreenOff(page);
});

test.describe("Firefox on Android (the audio file player)", () => {
  test.use({ userAgent: "Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0" });
  test("the loop starts over with the screen off there too", async ({ page }) => {
    await page.goto("/c/public/esittely");
    await choosePartIfAsked(page, "Tenori");
    await expect(page.locator(".dock")).toHaveAttribute("data-player", "file");
    await loopsWithScreenOff(page);
  });
});
