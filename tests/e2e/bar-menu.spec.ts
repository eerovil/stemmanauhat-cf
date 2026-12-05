import { expect, test, type Locator, type Page } from "@playwright/test";
import { choosePartIfAsked, hold, signInAs } from "./helpers";

/** The middle of a box on the screen. */
async function centre(locator: Locator) {
  const b = (await locator.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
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
  const looped = await centre(page.getByTestId("loop-area").first());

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
  const now = await centre(page.getByTestId("loop-area").first());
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
