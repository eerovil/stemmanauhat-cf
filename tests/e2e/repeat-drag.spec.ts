import { expect, test, type Page } from "@playwright/test";
import { choosePartIfAsked } from "./helpers";

/**
 * Esittelylaulu's four bars, timed as if bars 1–2 had a repeat sign after them: bars 1, 2,
 * 1, 2, 3, 4, each 4/3 s, 8 s as its MIDI. The line jumps back to bar 1 at the sign (2.67 s);
 * the second time round reaches bar 3, past the sign, at 5.33 s.
 */
async function withRepeat(page: Page) {
  const bars = [0, 1, 0, 1, 2, 3];
  const points = bars.flatMap((m, i) => [0, 1, 2, 3, 4].map((b) => [(i * 4 + b) / 3, m, b]));
  await page.route("**/esittely/**/timing.json", (route) =>
    route.fulfill({ json: { version: 1, measures: 4, duration: 8, points } }));
}

test("dragging the one-line score goes over a repeat sign to the bars after it, and back (#157)", async ({ page }) => {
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

  // In bar 2, before the repeat sign: a drag to the left goes over the sign to bar 3, as
  // it is played after the repeat, not into the repeated bars (#157).
  await progress.fill("2");
  await drag(380, -120);
  const on = await position();
  expect(on).toBeGreaterThan(16 / 3);

  // A drag back to the right comes back over the sign to the repeated bars just played.
  await drag(40, 120);
  const back = await position();
  expect(back).toBeGreaterThan(8 / 3);
  expect(back).toBeLessThan(16 / 3);
});
