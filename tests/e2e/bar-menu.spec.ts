import { expect, test, type Locator, type Page } from "@playwright/test";
import { choosePartIfAsked, hold, signInAs } from "./helpers";

/**
 * The middle of the part of a box that is on the screen: a loop of several bars on the one-line
 * score can be wider than the screen, and its own middle off it (#172).
 */
async function centre(locator: Locator) {
  const b = (await locator.boundingBox())!;
  const width = locator.page().viewportSize()!.width;
  const left = Math.max(0, b.x);
  const right = Math.min(width, b.x + b.width);
  return { x: (left + right) / 2, y: b.y + b.height / 2 };
}

/**
 * The middle of a box once it stands still on the screen. The one-line score slides to a new
 * loop's start (and may switch to its moving pieces once their image is decoded), so a box read
 * mid-slide is somewhere else (even off the screen) by the time it is clicked (#174). Three equal
 * reads 150 ms apart, inside the window, count as still.
 */
async function settledCentre(locator: Locator) {
  const page = locator.page();
  const seen: { x: number; y: number }[] = [];
  await expect
    .poll(async () => {
      const now = await centre(locator);
      seen.push(now);
      const size = page.viewportSize()!;
      const onScreen = now.x > 0 && now.x < size.width && now.y > 0 && now.y < size.height;
      const last3 = seen.slice(-3);
      return onScreen && last3.length === 3 && last3.every((c) => c.x === now.x && c.y === now.y);
    }, { intervals: [150] })
    .toBe(true);
  return seen.at(-1)!;
}

/** A point on the score's first line, `share` of the way across. */
async function onScore(page: Page, share: number) {
  const b = (await page.getByTestId("score").boundingBox())!;
  return { x: b.x + b.width * share, y: b.y + 60 };
}

test("a finger held on a bar opens its menu, which repeats that bar and turns the loop off (#158)", async ({ page }) => {
  // Kokeilulaulu: four bars of 2 s.
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await expect(page.locator(".hint-card")).toContainText("Paina pitkään tahtia");
  await page.getByRole("button", { name: "Selvä" }).click();
  const menu = page.getByTestId("press-menu");
  const at = await onScore(page, 0.6);

  // Held: the menu opens for the bar under the finger, and the release neither plays nor seeks.
  await hold(page, at.x, at.y);
  await expect(menu).toBeVisible();
  const title = (await menu.locator(".press-title").textContent())!;
  const bar = title.match(/Tahti (\d+)/)![1]!;
  await expect(page.locator(".press-area").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Kertaus pois" })).toHaveCount(0);

  await menu.getByRole("menuitem", { name: "Toista tätä tahtia" }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("loop-tag")).toHaveText(bar);
  await expect(page.getByTestId("loop-area")).toHaveCount(1);
  await expect(page.locator(".info-meta")).toContainText(`Tahti ${bar} /`);

  // The one-line score follows the music: aim at the shaded bar where it is now.
  const looped = await settledCentre(page.getByTestId("loop-area").first());

  // A tap beside the menu closes it, and nothing plays.
  await hold(page, looped.x, looped.y);
  await expect(menu.getByRole("menuitem", { name: "Kertaus pois" })).toBeVisible();
  await page.locator(".press-scrim").click({ position: { x: 20, y: 20 } });
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();

  // Up to four bars from a bar near the screen's left edge (shorter at the song's end, bar 4).
  await hold(page, 40, looped.y);
  const k = Number((await menu.locator(".press-title").textContent())!.match(/\d+/)![0]);
  // Kokeilulaulu has four bars: from bar k there are 5 − k left, and with one left the item is not there.
  const left = 5 - k;
  if (left > 1) {
    await menu.getByRole("menuitem", { name: `Toista ${left} tahtia tästä` }).click();
    await expect(page.getByTestId("loop-tag")).toHaveText(`${k}–4`);
  } else {
    await expect(menu.getByRole("menuitem", { name: /tahtia tästä/ })).toHaveCount(0);
    await menu.getByRole("menuitem", { name: "Toista tätä tahtia" }).click();
    await expect(page.getByTestId("loop-tag")).toHaveText("4");
  }

  // A right click opens the menu on a computer; Kertaus pois turns the loop off.
  const now = await settledCentre(page.getByTestId("loop-area").first());
  await page.mouse.click(now.x, now.y, { button: "right" });
  await menu.getByRole("menuitem", { name: "Kertaus pois" }).click();
  await expect(page.getByTestId("loop-tag")).toHaveCount(0);

  // The next plain tap on the score is a tap again: it plays.
  await page.touchscreen.tap(40, now.y);
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  await page.getByRole("button", { name: "Tauko" }).click();
});

test("Soita tästä tahdista plays from the held bar (#158)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  const at = await onScore(page, 0.6);
  await hold(page, at.x, at.y);
  const menu = page.getByTestId("press-menu");
  const bar = Number((await menu.locator(".press-title").textContent())!.match(/\d+/)![0]);
  await menu.getByRole("menuitem", { name: "Soita tästä tahdista" }).click();
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", new RegExp(`^(${bar - 1}|${bar})$`));
  await page.getByRole("button", { name: "Tauko" }).click();
});

test("Soita tästä tahdista on a bar outside the loop, paused, plays from that bar with the loop off (#158)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  const menu = page.getByTestId("press-menu");
  const at = await onScore(page, 0.6);
  await hold(page, at.x, at.y);
  const looped = Number((await menu.locator(".press-title").textContent())!.match(/\d+/)![0]);
  await menu.getByRole("menuitem", { name: "Toista tätä tahtia" }).click();
  await expect(page.getByTestId("loop-tag")).toHaveText(String(looped));
  // The line has moved to the looped bar: the screen's left edge shows an earlier one.
  const area = (await page.getByTestId("loop-area").first().boundingBox())!;
  await hold(page, 40, area.y + area.height / 2);
  const bar = Number((await menu.locator(".press-title").textContent())!.match(/\d+/)![0]);
  expect(bar).toBeLessThan(looped);
  await menu.getByRole("menuitem", { name: "Soita tästä tahdista" }).click();
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  await expect(page.getByTestId("loop-tag")).toHaveCount(0);
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", String(bar - 1));
  await page.getByRole("button", { name: "Tauko" }).click();
});

test("a press that moves exactly the drag distance while playing is a drag, not a hold (#160)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  const at = await onScore(page, 0.5);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 8, at.y);
  await page.waitForTimeout(700);
  await expect(page.getByTestId("press-menu")).toHaveCount(0);
  await page.mouse.up();
  // Let go, the drag seeks and the music goes on.
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  await expect(page.getByTestId("press-menu")).toHaveCount(0);
  await page.getByRole("button", { name: "Tauko" }).click();
});

test("a press let go off the score opens no menu (#160)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  const box = (await page.getByTestId("score-scroll").boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(x, box.y - 3);
  await page.mouse.up();
  await page.waitForTimeout(700);
  await expect(page.getByTestId("press-menu")).toHaveCount(0);
});

for (const share of [0.2, 0.5, 0.9]) {
  test(`on a short landscape screen the whole menu stays on the screen, held ${share} down the score (#160)`, async ({ page }) => {
    await page.setViewportSize({ width: 740, height: 300 });
    await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
    await choosePartIfAsked(page, "Tenori");
    await page.getByRole("button", { name: "Selvä" }).click();
    // The visible score: from its top down to the dock, which covers the rest.
    const box = (await page.getByTestId("score-scroll").boundingBox())!;
    const dock = (await page.locator(".dock").boundingBox())!;
    await hold(page, box.x + box.width / 2, box.y + 2 + (dock.y - box.y - 4) * share);
    const menu = page.getByTestId("press-menu");
    await expect(menu).toBeVisible();
    const m = (await menu.boundingBox())!;
    expect(m.y).toBeGreaterThanOrEqual(0);
    expect(m.y + m.height).toBeLessThanOrEqual(300);
    // The finger's release may land on an item: it chooses nothing, and the menu stays open.
    await expect(page.getByTestId("loop-tag")).toHaveCount(0);
    await menu.getByRole("menuitem", { name: "Toista tätä tahtia" }).click();
    await expect(page.getByTestId("loop-tag")).toHaveCount(1);
  });
}
