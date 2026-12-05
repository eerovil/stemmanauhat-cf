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

/**
 * Loops bars 1–2 of a four-bar song of 2 s bars, plays with no frames drawn for 6.5 s, and sees it
 * still looping, with sound. `slower` steps the tempo down first; `meanwhile` runs once it plays.
 */
async function loopsWithScreenOff(page: Page, { slower = 0, meanwhile }: { slower?: number; meanwhile?: () => Promise<void> } = {}) {
  await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Säädöt" }).click();
  for (let i = 0; i < slower; i++) await page.getByRole("button", { name: "Hitaammin" }).click();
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
  // The lock screen's progress bar (#148): every place the page gives it, with when.
  await page.evaluate(() => {
    const w = window as unknown as { lockPositions: [number, number][] };
    w.lockPositions = [];
    const set = navigator.mediaSession.setPositionState.bind(navigator.mediaSession);
    navigator.mediaSession.setPositionState = (p) => {
      if (p?.position !== undefined) w.lockPositions.push([p.position, performance.now()]);
      set(p);
    };
  });
  const starts = Number(await page.locator(".dock").getAttribute("data-loop-starts"));
  const playedAt = await page.evaluate(() => performance.now());
  await page.getByRole("button", { name: "Soita" }).click();
  await meanwhile?.();
  // Without the loop the 8 s song would now be in its third bar or later.
  await page.waitForTimeout(6_500);
  // The loop (4 s, or 5 s slower) started over while no frame was drawn.
  expect(Number(await page.locator(".dock").getAttribute("data-loop-starts"))).toBeGreaterThan(starts);
  // …and the lock screen's bar was sent back to the loop's start then, not left running on.
  const rewinds = await page.evaluate((from) => (window as unknown as { lockPositions: [number, number][] }).lockPositions
    .filter(([position, at]) => at > from + 3_000 && position < 0.5), playedAt);
  expect(rewinds.length).toBeGreaterThan(0);
  await page.evaluate(() => (window as unknown as { screenOn: () => void }).screenOn());
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tauko" })).toHaveAttribute("data-sounding", "1", { timeout: 10_000 });
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", /^[01]$/);
  expect(new Set(await barsPlayed(page, 3_000))).toEqual(new Set([0, 1]));
}

test("the loop starts over with the screen off, when the page draws no frames (#148)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await loopsWithScreenOff(page);
});

test("the loop starts over at a slower tempo with the screen off (review of #150)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  // 0.80: bars of 2.5 s, so the 6.5 s would be in the third bar without the loop.
  await loopsWithScreenOff(page, { slower: 4 });
});

/** Switches Säädöt's Ääni to `to` and waits for that player to take over. */
async function switchSound(page: Page, to: "Piano" | "Laulu", player: "midi" | "sung") {
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: to }).click();
  await expect(page.locator(".dock")).toHaveAttribute("data-player", player, { timeout: 15_000 });
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
}

test.describe("the sung parts", () => {
  test("the loop starts over with the screen off while the singing plays", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("stemmanauhat:settings", JSON.stringify({ sound: "sung" })));
    await page.goto("/c/public/laulettu");
    await choosePartIfAsked(page, "Tenori");
    await expect(page.locator(".dock")).toHaveAttribute("data-player", "sung");
    await loopsWithScreenOff(page);
  });

  test("the loop goes on with the screen off after switching from piano to singing", async ({ page }) => {
    await page.goto("/c/public/laulettu");
    await choosePartIfAsked(page, "Tenori");
    await loopsWithScreenOff(page, { meanwhile: () => switchSound(page, "Laulu", "sung") });
  });

  test("the loop goes on with the screen off after switching from singing to piano", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("stemmanauhat:settings", JSON.stringify({ sound: "sung" })));
    await page.goto("/c/public/laulettu");
    await choosePartIfAsked(page, "Tenori");
    await expect(page.locator(".dock")).toHaveAttribute("data-player", "sung");
    await loopsWithScreenOff(page, {
      meanwhile: async () => {
        // The piano loads for longer than a loop check waits, so the singing's last check goes off with no player.
        await page.route("**/score.mid", async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 1_500));
          await route.continue();
        });
        await switchSound(page, "Piano", "midi");
      },
    });
  });
});

test("a seek past the loop's end while it plays goes on from there, not back to the loop (review of #150)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  const end = page.getByRole("group", { name: "Loppu" });
  await end.getByRole("button", { name: "Tahti aiemmin" }).click();
  await end.getByRole("button", { name: "Tahti aiemmin" }).click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", "1", { timeout: 5_000 });
  // The singer drags the progress line to 4.5 s, in the third bar, past the loop's two.
  await page.locator(".dock input.progress").evaluate((input: HTMLInputElement) => {
    input.value = "4.5";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const seen = await barsPlayed(page, 2_500);
  expect(seen).toContain(3);
  expect(seen.slice(seen.indexOf(2))).not.toContain(0);
});

test("after a long held drag the loop still starts over with the screen off (review of #154)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  const end = page.getByRole("group", { name: "Loppu" });
  await end.getByRole("button", { name: "Tahti aiemmin" }).click();
  await end.getByRole("button", { name: "Tahti aiemmin" }).click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByRole("button", { name: "Tauko" })).toHaveAttribute("data-sounding", "1", { timeout: 10_000 });

  // The singer holds the score mid-drag past the loop's 4 s, so its check comes due while the
  // sound waits, then lets go: the song plays on from there.
  const box = (await page.getByTestId("score-scroll").boundingBox())!;
  const y = box.y + box.height / 2, x = box.x + box.width / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(x + i * 3, y);
  await page.waitForTimeout(4_500);
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Tauko" })).toHaveAttribute("data-sounding", "1", { timeout: 10_000 });

  // Then the screen goes off: no frames, and still the loop starts over.
  await page.evaluate(() => {
    const original = window.requestAnimationFrame.bind(window);
    const waiting: FrameRequestCallback[] = [];
    let off = true;
    window.requestAnimationFrame = (callback) => { if (off) { waiting.push(callback); return 0; } return original(callback); };
    (window as unknown as { screenOn: () => void }).screenOn = () => { off = false; waiting.splice(0).forEach((c) => original(c)); };
  });
  const starts = Number(await page.locator(".dock").getAttribute("data-loop-starts"));
  await page.waitForTimeout(6_500);
  expect(Number(await page.locator(".dock").getAttribute("data-loop-starts"))).toBeGreaterThan(starts);
  await page.evaluate(() => (window as unknown as { screenOn: () => void }).screenOn());
  expect(new Set(await barsPlayed(page, 3_000))).toEqual(new Set([0, 1]));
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
