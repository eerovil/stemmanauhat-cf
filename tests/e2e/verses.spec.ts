import { expect, test, type Page } from "@playwright/test";
import { choosePartIfAsked, gains, shownScore, signInAs } from "./helpers";

// Only the verse being sung is on the page (#206). Säkeistöt (tests/fixtures/make-verses.py) has a
// second a bar and plays 1 2 3, 1 2 3, 1 2 4 5 6; its recording sings that twice, 0.9 s a bar
// after a 1 s lead-in. Each syllable names its bar and line: "b1v2".

/** The words on the page, per bar, each once. */
async function words(page: Page): Promise<string[]> {
  return page.locator("svg.words text").evaluateAll((els) =>
    [...new Set(els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent!.trim()))].sort());
}

async function open(page: Page) {
  await signInAs(page, "/c/naiskuoro/sakeistot", "laulaja2@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  await expect(shownScore(page)).toBeVisible();
}

const seek = (page: Page, seconds: number) => page.locator("input.progress").fill(String(seconds));
/** Always on the page: the third ending, the one-line chorus of both parts, and a bar with more lines than times played. */
const ALWAYS = ["b4v3", "b5v1", "b6v1", "b6v2", "basso5"];
const withAlways = (...w: string[]) => [...w, ...ALWAYS].sort();

test("one verse at a time, the right one after a seek while paused, and the notes stay put", async ({ page }) => {
  await open(page);
  const notes = () => page.locator("[data-testid=score] svg:not(.highlights):not(.words) g.vf-stavenote").evaluateAll((els) => {
    const left = els[0]!.getBoundingClientRect();
    return els.map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.x - left.x), Math.round(b.y)]; });
  });
  await expect.poll(() => words(page)).toEqual(withAlways("b1v1", "b2v1", "b3v1"));
  const before = await notes();
  expect(before.length).toBeGreaterThan(0);

  // The words are under the notes on one line; the other part's, sung at once, on the next.
  const top = async (text: string) => (await page.locator("svg.words text", { hasText: text }).first().boundingBox())!.y;
  const line = await top("b1v1");
  expect(await top("b4v3")).toBeCloseTo(line, 0);
  expect(await top("b5v1")).toBeCloseTo(line, 0);
  expect(await top("basso5")).toBeGreaterThan(line + 5);
  expect(await top("b6v2")).toBeGreaterThan(await top("b6v1") + 5);

  // Bar 2 the first time: bar 1 already shows what it is sung with next.
  await seek(page, 1.5);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v2", "b2v1", "b3v1"));
  await seek(page, 3.5);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
  expect(await top("b1v2")).toBeCloseTo(line, 0);
  // The third time round goes past bar 3, which keeps its last words.
  await seek(page, 6.5);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v3", "b2v3", "b3v2"));
  expect(await notes()).toEqual(before);
  await seek(page, 0);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v1", "b2v1", "b3v1"));
});

test("the words change by themselves as the song plays", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Soita" }).click();
  const bar1 = async () => (await words(page)).filter((w) => w.startsWith("b1"));
  await expect.poll(bar1).toEqual(["b1v2"]);
  await expect.poll(bar1, { timeout: 10_000 }).toEqual(["b1v3"]);
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
});

test("a practice loop keeps to the verse it loops", async ({ page }) => {
  await open(page);
  await seek(page, 3.5);
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  // Four bars from here, less one: bars 1 to 3 of the second time round.
  await page.getByRole("group", { name: "Loppu" }).getByRole("button", { name: "Tahti aiemmin" }).click();
  await seek(page, 4.5);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Pois" }).click();
  await expect.poll(() => words(page)).toEqual(withAlways("b1v3", "b2v2", "b3v2"));
});

test("the sung parts and a recording with more rounds than the piano show the verse they sing", async ({ page }) => {
  await open(page);
  await seek(page, 3.5);
  await page.getByRole("button", { name: "Säädöt" }).click();
  const sound = page.getByRole("group", { name: "Ääni" });
  await sound.getByRole("button", { name: "Laulu" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "sung");
  await expect.poll(() => words(page)).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
  await seek(page, 6.5);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v3", "b2v3", "b3v2"));
  await seek(page, 3.5);

  // Paused, the recording opens at the same bar of the same verse.
  await sound.getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  const rounds = async () => (await words(page)).filter((w) => /^b[123]/.test(w));
  await expect.poll(rounds).toEqual(["b1v2", "b2v2", "b3v2"]);
  // The second time through the whole song starts from the first verse again.
  await seek(page, 11.2);
  await expect.poll(rounds).toEqual(["b1v1", "b2v1", "b3v1"]);
  await seek(page, 13.8);
  await expect.poll(rounds).toEqual(["b1v2", "b2v2", "b3v2"]);
  await seek(page, 16.5);
  await expect.poll(rounds).toEqual(["b1v3", "b2v3", "b3v2"]);
  await sound.getByRole("button", { name: "Piano" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "midi");
  await expect.poll(rounds).toEqual(["b1v3", "b2v3", "b3v2"]);
});

test("the page view and a new size keep the verse", async ({ page }) => {
  await open(page);
  await seek(page, 3.5);
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Oma" }).click();
  await expect(page.locator(".player.one-line")).toHaveCount(0);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
  await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Kaikki" }).click();
  await expect(page.locator(".player.one-line")).toHaveCount(1);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
});

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1300, height: 800 }, isMobile: false, hasTouch: false });
  test("one verse at a time", async ({ page }) => {
    await open(page);
    await seek(page, 3.5);
    await expect.poll(() => words(page)).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
  });
});

test.describe("Firefox on Android (the score slides as picture pieces)", () => {
  test.use({ userAgent: "Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0" });
  test("the words are on the moving pieces, one verse at a time", async ({ page }) => {
    await open(page);
    await expect(page.locator(".score-pieces .piece").first()).toBeVisible();
    const onPieces = () => page.locator(".score-pieces .piece svg.words text").evaluateAll((els) =>
      [...new Set(els.map((e) => e.textContent!.trim()))].sort());
    await expect.poll(onPieces).toEqual(withAlways("b1v1", "b2v1", "b3v1"));
    await seek(page, 3.5);
    await expect.poll(onPieces).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
    await expect(page.locator(".score > svg.words text")).toHaveCount(0);
  });
});
