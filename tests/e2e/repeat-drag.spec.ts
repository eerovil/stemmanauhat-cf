import { expect, test, type Page } from "@playwright/test";
import { choosePartIfAsked } from "./helpers";

/**
 * Esittelylaulu's bars of 2 s, timed as if bar 3 repeated back to bar 1: bars 1, 2, 3, then
 * bar 1 again, 8 s as its MIDI. The line jumps back to bar 1 at 6 s, where the repeat sign is.
 */
async function withRepeat(page: Page) {
  const bars = [0, 1, 2, 0];
  const points = bars.flatMap((m, i) => [0, 1, 2, 3, 4].map((b) => [i * 2 + b / 2, m, b]));
  await page.route("**/esittely/**/timing.json", (route) =>
    route.fulfill({ json: { version: 1, measures: 4, duration: 8, points } }));
}

test("dragging the one-line score goes on past a repeat sign, and back over it (#157)", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 839 });
  await withRepeat(page);
  await page.goto("/c/public/esittely");
  await choosePartIfAsked(page, "Tenori");
  const progress = page.locator("input.progress");
  await expect(progress).toHaveAttribute("max", "8");
  const position = async () => Number(await progress.inputValue());
  const line = (await page.getByTestId("score-scroll").boundingBox())!;
  const drag = async (from: number, by: number) => {
    const y = line.y + line.height / 2;
    await page.mouse.move(line.x + from, y);
    await page.mouse.down();
    for (let i = 1; i <= 16; i++) await page.mouse.move(line.x + from + (by * i) / 16, y);
    await page.mouse.up();
  };

  // In bar 3, before the repeat sign: a long drag to the left goes on into the
  // second pass of bar 1, where it used to stop at the sign.
  await progress.fill("5");
  await drag(380, -340);
  const on = await position();
  expect(on).toBeGreaterThan(6.3);

  // And a drag to the right from there comes back over the sign into bar 3.
  await drag(40, 340);
  expect(await position()).toBeLessThan(5.7);
});
