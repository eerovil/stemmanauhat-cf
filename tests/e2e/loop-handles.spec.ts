import { expect, test, type Locator, type Page } from "@playwright/test";
import { choosePartIfAsked, shownScore, signInAs } from "./helpers";

/** The middle of a box on the screen. */
async function centre(locator: Locator) {
  const b = (await locator.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

type Point = { x: number; y: number };

/** The corner of the score, where the loop's layer sits, on the screen now (the line may have moved). */
async function origin(page: Page): Promise<Point> {
  const b = (await page.locator(".loop-layer").boundingBox())!;
  return { x: b.x, y: b.y };
}

/** Drags a loop handle to the middle of a bar with the mouse, in small steps as a finger does. */
async function dragHandle(page: Page, which: "from" | "to" | "mid", bar: Point) {
  // The line may still be gliding to where the last release moved the music.
  let last = { x: NaN, y: NaN };
  await expect.poll(async () => {
    const now = await origin(page);
    const still = Math.abs(now.x - last.x) < 0.5 && Math.abs(now.y - last.y) < 0.5;
    last = now;
    return still;
  }, { intervals: [100] }).toBe(true);
  const from = await centre(page.getByTestId(`loop-handle-${which}`));
  // The bar is given in the score's own place: where it is on the screen now.
  const o = await origin(page);
  const to = { x: o.x + bar.x, y: o.y + bar.y };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

/**
 * Turns the loop on over the whole of Kokeilulaulu (four bars of 2 s), notes where each bar is
 * on the screen from the shaded area, and shortens the loop to bars 1–2.
 */
async function loopFirstTwoBars(page: Page) {
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  await expect(page.getByTestId("loop-tag")).toHaveText("1–4");
  const areas = page.getByTestId("loop-area");
  await expect(areas).toHaveCount(4);
  const o = await origin(page);
  const bars = (await Promise.all([0, 1, 2, 3].map((i) => centre(areas.nth(i))))).map((b) => ({ x: b.x - o.x, y: b.y - o.y }));
  const end = page.getByRole("group", { name: "Loppu" });
  await end.getByRole("button", { name: "Tahti aiemmin" }).click();
  await end.getByRole("button", { name: "Tahti aiemmin" }).click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await expect(page.getByTestId("loop-tag")).toHaveText("1–2");
  await expect(areas).toHaveCount(2);
  return bars;
}

/** Drags each of the three handles and checks the loop's bars, and that nothing played. */
async function dragsAllThree(page: Page, bars: Point[]) {
  const tag = page.getByTestId("loop-tag");
  // The end's handle to bar 3: bars 1–3.
  await dragHandle(page, "to", bars[2]!);
  await expect(tag).toHaveText("1–3");
  // Neither sought nor slid the line: the music is still at the first bar.
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", "0");
  // The start's handle to bar 2: bars 2–3, and the music, at bar 1, moves into the loop.
  await dragHandle(page, "from", bars[1]!);
  await expect(tag).toHaveText("2–3");
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", "1");
  // The middle handle (taken at bar 2 or 3) to the last bar: the loop keeps its length and stops
  // at the song's end, bars 3–4.
  await dragHandle(page, "mid", bars[3]!);
  await expect(tag).toHaveText("3–4");
  // …and back to the first bar: bars 1–2.
  await dragHandle(page, "mid", bars[0]!);
  await expect(tag).toHaveText("1–2");
  // The start never passes the end: dragged past it, the loop is one bar.
  await dragHandle(page, "from", bars[2]!);
  await expect(tag).toHaveText("2");
  // Dragging never played the song.
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
  // The loop is remembered as dragged.
  await page.getByRole("button", { name: "Säädöt" }).click();
  await expect(page.getByTestId("loop-from")).toHaveText("Tahti 2");
  await expect(page.getByTestId("loop-to")).toHaveText("Tahti 2");
}

test("a singer drags the loop's three handles on the one-line score (#152)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  // The area and its handles show only while the loop is on.
  await expect(page.getByTestId("loop-area")).toHaveCount(0);
  await expect(page.getByTestId("loop-handle-from")).toHaveCount(0);
  const bars = await loopFirstTwoBars(page);
  await dragsAllThree(page, bars);
});

test("a singer drags the loop's three handles in the page view (#152)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Oma" }).click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  const scrollY = await page.evaluate(() => window.scrollY);
  const bars = await loopFirstTwoBars(page);
  await dragsAllThree(page, bars);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
});

test("while the music plays, a held handle changes nothing the music does until let go (#152)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  const bars = await loopFirstTwoBars(page);
  const tag = page.getByTestId("loop-tag");
  const cursor = page.getByTestId("cursor");
  const dock = page.locator(".dock");
  await dragHandle(page, "to", bars[2]!);
  await expect(tag).toHaveText("1–3");
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(cursor).toHaveAttribute("data-measure", "1", { timeout: 5000 });
  const starts = await dock.getAttribute("data-loop-starts");
  // Hold the end's handle on bar 1, behind the music: the score shows the new loop…
  const from = await centre(page.getByTestId("loop-handle-to"));
  const o = await origin(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(o.x + bars[0]!.x, o.y + bars[0]!.y, { steps: 8 });
  await expect(tag).toHaveText("1");
  await expect(page.getByTestId("loop-area")).toHaveCount(1);
  // …but the music plays on to bar 3 as the old loop says, never starting over.
  await expect(cursor).toHaveAttribute("data-measure", "2", { timeout: 5000 });
  expect(await dock.getAttribute("data-loop-starts")).toBe(starts);
  // Let go: now the music takes the new loop.
  await page.mouse.up();
  await expect(cursor).toHaveAttribute("data-measure", "0");
  await expect(tag).toHaveText("1");
  await page.getByRole("button", { name: "Säädöt" }).click();
  await expect(page.getByTestId("loop-to")).toHaveText("Tahti 1");
});

/**
 * Kokeilulaulu's four bars, timed as if bars 3 and 4 repeated back to bars 1 and 2: bar 1, 2,
 * 3, 4, then 1 and 2 again (play-throughs 0–5). The loop's steps are the timing's, so a loop can
 * run from a bar back to an earlier one on the same line.
 */
async function withRepeat(page: Page) {
  const bars = [0, 1, 2, 3, 0, 1];
  const points = bars.flatMap((m, i) => [0, 1, 2, 3, 4].map((b) => [i * 2 + b / 2, m, b]));
  await page.route("**/kokeilu/**/timing.json", (route) =>
    route.fulfill({ json: { version: 1, measures: 4, duration: 12, points } }));
}

/** Opens Kokeilulaulu with the repeat, turns the loop on and sets its ends with Säädöt's steppers. */
async function repeatLoop(page: Page, startLater: number, endLater: number, tag: string) {
  await withRepeat(page);
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  await expect(page.getByTestId("loop-tag")).toHaveText("1–4");
  const o = await origin(page);
  const areas = page.getByTestId("loop-area");
  const bars = (await Promise.all([0, 1, 2, 3].map((i) => centre(areas.nth(i))))).map((b) => ({ x: b.x - o.x, y: b.y - o.y }));
  for (let i = 0; i < startLater; i++) await page.getByRole("group", { name: "Alku" }).getByRole("button", { name: "Tahti myöhemmin" }).click();
  for (let i = 0; i < endLater; i++) await page.getByRole("group", { name: "Loppu" }).getByRole("button", { name: "Tahti myöhemmin" }).click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await expect(page.getByTestId("loop-tag")).toHaveText(tag);
  return bars;
}

test("a loop from bar 2 back over a repeat to bar 1 keeps both ends' handles to take (review of #156)", async ({ page }) => {
  const bars = await repeatLoop(page, 1, 1, "2–1");
  const from = (await page.getByTestId("loop-handle-from").boundingBox())!;
  const to = (await page.getByTestId("loop-handle-to").boundingBox())!;
  // One line, one place: the start above, the end below.
  expect(Math.abs(from.x - to.x)).toBeLessThan(1);
  expect(from.y + from.height).toBeLessThanOrEqual(to.y + 1);
  const tag = page.getByTestId("loop-tag");
  await dragHandle(page, "from", bars[2]!);
  await expect(tag).toHaveText("3–1");
  await dragHandle(page, "to", bars[1]!);
  await expect(tag).toHaveText("3–2");
});

test("a loop from bar 4 back to bar 1 has its middle handle on a shaded bar, not the gap (review of #156)", async ({ page }) => {
  await repeatLoop(page, 3, 1, "4–1");
  const areas = page.getByTestId("loop-area");
  await expect(areas).toHaveCount(2);
  const mid = await centre(page.getByTestId("loop-handle-mid"));
  const boxes = await Promise.all([0, 1].map(async (i) => (await areas.nth(i).boundingBox())!));
  expect(boxes.some((b) => mid.x >= b.x && mid.x <= b.x + b.width)).toBe(true);
});

test("a drag the browser cancels leaves the loop as it was; a lost capture does not end it (review of #156)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  const bars = await loopFirstTwoBars(page);
  const tag = page.getByTestId("loop-tag");
  const handle = page.getByTestId("loop-handle-to");
  await page.evaluate(() => window.addEventListener("pointerdown", (e) => { (window as any).lastPointer = e.pointerId; }, true));
  const fire = (type: string) => handle.evaluate((el, t) =>
    el.dispatchEvent(new PointerEvent(t, { pointerId: (window as any).lastPointer, bubbles: true })), type);
  const o = await origin(page);
  // Cancelled: the loop and the music stay as they were, and the release after does nothing.
  let from = await centre(handle);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(o.x + bars[2]!.x, o.y + bars[2]!.y, { steps: 8 });
  await expect(tag).toHaveText("1–3");
  await fire("pointercancel");
  await expect(tag).toHaveText("1–2");
  await page.mouse.up();
  await expect(tag).toHaveText("1–2");
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", "0");
  // The capture lost (the layer moved to Firefox's pieces): the drag goes on to the release.
  from = await centre(handle);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(o.x + bars[2]!.x, o.y + bars[2]!.y, { steps: 8 });
  await fire("lostpointercapture");
  await page.mouse.move(o.x + bars[3]!.x, o.y + bars[3]!.y, { steps: 8 });
  await expect(tag).toHaveText("1–4");
  await page.mouse.up();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await expect(page.getByTestId("loop-to")).toHaveText("Tahti 4");
});

test("with Säädöt open, the handles stay under the dimmed backdrop: a tap there closes the sheet (review of #156)", async ({ page }) => {
  await signInAs(page, "/c/jm/kokeilu", "laulaja@example.com");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Oma" }).click();
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  const tag = page.getByTestId("loop-tag");
  await expect(tag).toHaveText("1–4");
  // Each handle is under the backdrop or the sheet, never on top of them.
  const hits: Record<string, string> = {};
  for (const w of ["mid", "to", "from"] as const) {
    const at = await centre(page.getByTestId(`loop-handle-${w}`));
    hits[w] = await page.evaluate(([x, y]) => {
      const e = document.elementFromPoint(x!, y!);
      return e?.closest(".loop-handle") ? "handle" : e?.closest(".sheet") ? "sheet" : e?.className ?? "";
    }, [at.x, at.y]);
  }
  expect(Object.values(hits).every((h) => h === "backdrop" || h === "sheet")).toBe(true);
  // A drag from a handle above the sheet only closes it.
  const shown = (["mid", "to", "from"] as const).find((w) => hits[w] === "backdrop")!;
  expect(shown).toBeTruthy();
  const at = await centre(page.getByTestId(`loop-handle-${shown}`));
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 150, at.y, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Säädöt" })).toBeVisible();
  await expect(tag).toHaveText("1–4");
});

test.describe("Firefox on Android (moving picture pieces)", () => {
  test.use({ userAgent: "Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0" });
  test("the loop's area moves with the pieces, and its handles drag there too", async ({ page }) => {
    await page.goto("/c/public/esittely");
    await choosePartIfAsked(page, "Tenori");
    await page.getByRole("button", { name: "Selvä" }).click();
    await expect(page.locator(".score-pieces canvas").first()).toBeVisible();
    const bars = await loopFirstTwoBars(page);
    // With the cursor, in the layer the pieces' animation moves.
    await expect(page.locator(".movers .loop-layer")).toHaveCount(1);
    await dragsAllThree(page, bars);
  });
});

async function edgeScrolls(page: Page) {
  await page.goto("/c/public/pitka");
  // A long song's first drawing takes a while.
  await expect(shownScore(page)).toBeVisible({ timeout: 30_000 });
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  // Halfway through a long song, its bars wider than the screen.
  await page.locator("input.progress").fill("300");
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  const shown = await page.getByTestId("loop-tag").textContent();
  const first = Number(shown!.split("–")[0]);
  expect(first).toBeGreaterThan(10);
  const line = (await page.getByTestId("score-scroll").boundingBox())!;
  const handle = await centre(page.getByTestId("loop-handle-from"));
  expect(handle.x).toBeGreaterThan(line.x + 60);
  // Where the score's corner is: the line moved as a whole, or as Firefox's pieces.
  const slide = async () => Math.round((await origin(page)).x);
  const before = await slide();
  const bar = await page.getByTestId("cursor").getAttribute("data-measure");
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(line.x + 5, handle.y, { steps: 6 });
  await page.waitForTimeout(2_500);
  // The line slid back under the finger, and the loop's start went with it, past the bars first shown.
  expect(await slide()).toBeGreaterThan(before + 100);
  const held = await page.getByTestId("loop-tag").textContent();
  expect(Number(held!.split("–")[0])).toBeLessThan(first);
  await page.mouse.up();
  // Let go, the line is back at the music, which was in the loop and never moved.
  await expect.poll(slide).toBeLessThan(before + 2);
  expect(await slide()).toBeGreaterThan(before - 2);
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", bar!);
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
}

test("in the one-line view, a handle held at the screen's edge scrolls the line along (#152)", async ({ page }) => {
  await edgeScrolls(page);
});

test.describe("Firefox on Android, a handle at the edge", () => {
  test.use({ userAgent: "Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0" });
  test("scrolls the moving pieces along too (#152)", async ({ page }) => {
    // Cutting a long song into pieces takes this browser some 25 s.
    test.setTimeout(120_000);
    await edgeScrolls(page);
  });
});
