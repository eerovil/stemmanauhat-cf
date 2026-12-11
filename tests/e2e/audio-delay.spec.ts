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
