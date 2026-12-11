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
