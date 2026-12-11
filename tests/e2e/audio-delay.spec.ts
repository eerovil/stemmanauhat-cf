import { expect, test } from "@playwright/test";
import { choosePartIfAsked, playAndSeeCursorMove } from "./helpers";

async function openSettings(page: import("@playwright/test").Page) {
  const selva = page.getByRole("button", { name: "Selvä" });
  if (await selva.count()) await selva.click();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.locator("details.advanced summary").click();
}

test("Säädöt › Lisäasetukset sets an audio delay that the device keeps, and the score still plays (#208)", async ({ page }) => {
  await page.goto("/c/public/esittely");
  await choosePartIfAsked(page, "Tenori");
  await openSettings(page);
  const delay = page.getByRole("slider", { name: "Äänen viive" });
  await expect(delay).toHaveValue("0");
  await delay.fill("300");
  await expect(page.locator(".others-row", { has: delay }).locator(".others-value")).toHaveText("300 ms");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("stemmanauhat:audio-delay"))).toBe("300");

  // Kept for the next visit (the device's value, not the song's).
  await page.reload();
  await choosePartIfAsked(page, "Tenori");
  await openSettings(page);
  await expect(page.getByRole("slider", { name: "Äänen viive" })).toHaveValue("300");
  await page.reload();
  await choosePartIfAsked(page, "Tenori");
  await playAndSeeCursorMove(page);
});

test("with an audio delay the score waits at the start for it, then follows the music (#208)", async ({ page }) => {
  await page.goto("/c/public/esittely");
  await page.evaluate(() => localStorage.setItem("stemmanauhat:audio-delay", "500"));
  await page.reload();
  await choosePartIfAsked(page, "Tenori");
  const selva = page.getByRole("button", { name: "Selvä" });
  if (await selva.count()) await selva.click();
  await expect(page.locator("button.play")).toBeEnabled();
  // The progress bar shows the score's time: it stays at the start while the first half second
  // is on its way to the ears, then moves on.
  const seen = await page.evaluate(async () => {
    const bar = document.querySelector<HTMLInputElement>("input.progress")!;
    document.querySelector<HTMLButtonElement>("button.play")!.click();
    const values: number[] = [];
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 50));
      values.push(Number(bar.value));
    }
    return values;
  });
  expect(seen.every((v) => v === 0)).toBe(true);
  await expect(page.locator("input.progress")).not.toHaveValue("0", { timeout: 5_000 });
  await page.getByRole("button", { name: "Tauko" }).click();
});

test("with an audio delay a song that ends by itself plays out its last moments on the score (#208)", async ({ page }) => {
  await page.goto("/c/public/esittely");
  await page.evaluate(() => localStorage.setItem("stemmanauhat:audio-delay", "500"));
  await page.reload();
  await choosePartIfAsked(page, "Tenori");
  const selva = page.getByRole("button", { name: "Selvä" });
  if (await selva.count()) await selva.click();
  await expect(page.locator("button.play")).toBeEnabled();
  const bar = page.locator("input.progress");
  const end = Number(await bar.getAttribute("max"));
  await bar.fill(String(Math.round((end - 1) * 10) / 10));
  // Each sample: the score's time on the bar, and whether the music has stopped.
  const seen = await page.evaluate(async () => {
    const bar = document.querySelector<HTMLInputElement>("input.progress")!;
    const play = document.querySelector<HTMLButtonElement>("button.play")!;
    play.click();
    const values: { t: number; stopped: boolean }[] = [];
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 50));
      values.push({ t: Number(bar.value), stopped: play.getAttribute("aria-label") !== "Tauko" });
    }
    return values;
  });
  const stoppedAt = seen.findIndex((s) => s.stopped);
  expect(stoppedAt).toBeGreaterThan(0);
  const afterEnd = seen.slice(stoppedAt);
  // The music stopped, but the half second still on its way is shown before the score settles at the end.
  expect(afterEnd.some((s) => s.t <= end - 0.2)).toBe(true);
  expect(afterEnd.at(-1)!.t).toBeCloseTo(end, 0);
});
