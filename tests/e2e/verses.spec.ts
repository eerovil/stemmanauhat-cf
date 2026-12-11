import { expect, test, type Page } from "@playwright/test";
import { choosePartIfAsked, gains, shownScore, signInAs } from "./helpers";

// Only the verse being sung is on the page (#206). Säkeistöt (tests/fixtures/make-verses.py) has a
// second a bar and plays 1 2 3, 1 2 3, 1 2 4 5 6; its recording sings that twice, 0.9 s a bar
// after a 1 s lead-in. Each syllable names its bar and line: "b1v2"; bar 2's second ones are "w"s.

/** The words on the page, per bar, each once: the syllables that name their bar. */
async function words(page: Page): Promise<string[]> {
  return page.locator("svg.words text").evaluateAll((els) =>
    [...new Set(els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent!.trim())
      .filter((t) => /^(b\d|basso)/.test(t)))].sort());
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

  // Bar 2 the first time: bar 1, on the screen, keeps its words until the music jumps back.
  await seek(page, 1.5);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v1", "b2v1", "b3v1"));
  await seek(page, 3.5);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
  expect(await top("b1v2")).toBeCloseTo(line, 0);
  // The third time round goes past bar 3, which keeps its last words.
  await seek(page, 6.5);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v3", "b2v3", "b3v2"));
  expect(await notes()).toEqual(before);
  await seek(page, 0);
  await expect.poll(() => words(page)).toEqual(withAlways("b1v1", "b2v1", "b3v1"));

  // The dashes between syllables go with their verse: none is left on the score, one shows.
  const dash = (els: Element[]) => els.filter((e) => /^[-–]+$/.test(e.textContent!.trim()) && e.getBoundingClientRect().width > 0).length;
  expect(await page.locator("[data-testid=score] svg:not(.highlights):not(.words) text").evaluateAll(dash)).toBe(0);
  expect(await page.locator("svg.words g[data-bar='1'] text").evaluateAll(dash)).toBe(1);
});

test("a bar on the screen keeps its words until the music jumps back", async ({ page }) => {
  await open(page);
  // Each frame: the words of each bar on the screen, and the bar playing.
  await page.evaluate(() => {
    const w = window as unknown as { changes: string[] };
    w.changes = [];
    let was: { bar: number; words: Map<string, string> } | null = null;
    const look = () => {
      const words = new Map<string, string>();
      for (const g of document.querySelectorAll<SVGGElement>("svg.words g[data-bar]")) {
        const r = g.getBoundingClientRect();
        if (r.width && r.right > 0 && r.left < innerWidth) words.set(g.dataset.bar!, (words.get(g.dataset.bar!) ?? "") + g.dataset.verse);
      }
      const bar = Number(document.querySelector<HTMLElement>("[data-testid=cursor]")?.dataset.measure ?? -1);
      if (was) {
        for (const [b, v] of words) {
          const before = was.words.get(b);
          if (before !== undefined && before !== v) w.changes.push(`${bar < was.bar ? "jump" : "no jump"}: bar ${b}`);
        }
      }
      was = { bar, words };
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.getByRole("button", { name: "Soita" }).click();
  await expect.poll(() => words(page), { timeout: 10_000 }).toContain("b1v3");
  const changes = await page.evaluate(() => (window as unknown as { changes: string[] }).changes);
  expect(changes.length).toBeGreaterThan(0);
  expect(changes.filter((c) => !c.startsWith("jump"))).toEqual([]);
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
  // Off again: bar 1, on the screen, still keeps the words it was sung with.
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Pois" }).click();
  await expect.poll(() => words(page)).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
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

test.describe("a phone's width, a loop handle held at the edge", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: false, hasTouch: false });
  test("bars the held handle peeks back to keep their words, as they are on the screen", async ({ page }) => {
    await open(page);
    const bar1 = () => page.locator("svg.words g[data-bar='0'] text").evaluateAll((els) =>
      els.map((e) => e.textContent!.trim()).filter((t) => /^b1/.test(t)));
    const line = (await page.getByTestId("score-scroll").boundingBox())!;
    const bar1Shown = async () => {
      const b = await page.locator("svg.words g[data-bar='0'] text").first().boundingBox();
      return !!b && b.x + b.width > line.x && b.x < line.x + line.width;
    };
    await seek(page, 4.5);
    await page.getByRole("button", { name: "Säädöt" }).click();
    await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
    await page.getByRole("button", { name: "Sulje säädöt" }).click();
    // Bar 3 the second time: bar 1 has slid off the screen, so it shows its next verse already.
    await seek(page, 5.5);
    await expect.poll(bar1).toEqual(["b1v3"]);
    expect(await bar1Shown()).toBe(false);
    // Back to bar 2: bar 1 is on the screen, with the words it was just sung with.
    await seek(page, 4.5);
    await expect.poll(bar1).toEqual(["b1v2"]);
    // The loop's start handle held at the left edge slides the line back to bar 1 ...
    const handle = (await page.getByTestId("loop-handle-from").boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(line.x + 5, handle.y + handle.height / 2, { steps: 6 });
    await page.waitForTimeout(2_000);
    // ... and as the music goes on to bar 3, bar 1, on the screen, keeps its words.
    await seek(page, 5.5);
    await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", "2");
    expect(await bar1Shown()).toBe(true);
    expect(await bar1()).toEqual(["b1v2"]);
    await page.mouse.up();
  });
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
      [...new Set(els.map((e) => e.textContent!.trim()).filter((t) => /^(b\d|basso)/.test(t)))].sort());
    await expect.poll(onPieces).toEqual(withAlways("b1v1", "b2v1", "b3v1"));
    await seek(page, 3.5);
    await expect.poll(onPieces).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
    await expect(page.locator(".score > svg.words text")).toHaveCount(0);
  });

  test("a new layout leaves no words on the old pieces, also after a seek while it is made", async ({ page }) => {
    await open(page);
    await expect(page.locator(".score-pieces .piece svg.words").first()).toBeAttached();
    const oldPiece = await page.locator(".score-pieces .piece").first().elementHandle();
    // The new layout's pictures come late, so the old pieces stay on the screen meanwhile.
    await page.evaluate(() => {
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = function () { return new Promise((r) => setTimeout(r, 4000)).then(() => decode.call(this)); };
    });
    await page.setViewportSize({ width: 700, height: 800 });
    await expect(page.locator(".score > svg.words text").first()).toBeAttached();
    await seek(page, 3.5);
    await expect.poll(() => words(page)).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
    expect(await oldPiece!.evaluate((e) => e.isConnected)).toBe(true);
    await expect(page.locator(".score-pieces .piece svg.words")).toHaveCount(0);
    // The new pieces carry the verse.
    const onPieces = () => page.locator(".score-pieces .piece svg.words text").evaluateAll((els) =>
      [...new Set(els.map((e) => e.textContent!.trim()).filter((t) => /^(b\d|basso)/.test(t)))].sort());
    await expect.poll(onPieces, { timeout: 15_000 }).toEqual(withAlways("b1v2", "b2v2", "b3v2"));
    expect(await oldPiece!.evaluate((e) => e.isConnected)).toBe(false);
  });
});

test.describe("the page view, a line too many for the screen", () => {
  test.use({ viewport: { width: 412, height: 560 } });
  test("back to an earlier line the page jumps at once, its words already the verse sung next", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Säädöt" }).click();
    await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Oma" }).click();
    for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "Suurenna nuottia" }).click();
    await page.getByRole("button", { name: "Säädöt" }).click();
    await seek(page, 3.2);
    // Each frame: how far the page is scrolled, and the verse of bar 1's words.
    await page.evaluate(() => {
      const w = window as unknown as { frames: [number, string][] };
      w.frames = [];
      const look = () => {
        const g = document.querySelector<SVGGElement>("svg.words g[data-bar='0']");
        w.frames.push([Math.round(window.scrollY), g?.dataset.verse ?? ""]);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    // Bar 3 is on a line further down: the page scrolls to it, then the music goes back to bar 1.
    await page.getByRole("button", { name: "Soita" }).click();
    await expect.poll(() => words(page), { timeout: 10_000 }).toContain("b1v3");
    await page.waitForTimeout(500);
    const frames = await page.evaluate(() => (window as unknown as { frames: [number, string][] }).frames);
    const lowest = Math.max(...frames.map(([y]) => y));
    expect(lowest).toBeGreaterThan(100);
    const up = frames.flatMap(([y, verse], i) => (i > 0 && y < frames[i - 1]![0] ? [{ from: frames[i - 1]![0], to: y, verse }] : []));
    // One step, all the way back, in the frame the new verse shows: no slow scroll past changing words.
    expect(up).toEqual([{ from: lowest, to: frames.at(-1)![0], verse: "3" }]);
    expect(frames.findIndex(([, verse]) => verse === "3")).toBe(frames.findIndex(([y], i) => i > 0 && y < frames[i - 1]![0]));
  });
});
