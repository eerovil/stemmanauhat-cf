import { expect, test, type Page } from "@playwright/test";
import { choosePartIfAsked } from "./helpers";

// The one-line view slides the whole score, so a line's clef, key and time signature
// scrolled away at the start. They stay pinned at the left edge now (player/pinned.ts).
// tests/fixtures/signatures (make-signatures.py) changes them along the way; its bars
// (0-based) and where they start:
//   0  treble 8 / bass clef, one flat, 4/4        (0 s)
//   8  3/4                                        (16 s)
//   12 two sharps (a natural cancels the flat), 4/4 again (22 s)
//   16 three sharps                               (30 s)
//   19 the first staff goes to the bass clef, drawn at the end of this bar, so from bar 21 on (38 s)
//   24 C major: no sharps or flats, only naturals cancelling the three sharps (46 s)
const BARS = 26;

/**
 * The glyph shapes of every sign group of a kind under `root`, in document order; with
 * `last`, only each group's last glyphs (a key change draws naturals before the new key).
 */
function shapes(root: ReturnType<Page["locator"]>, kind: "clef" | "keysignature" | "timesignature", last = 0) {
  return root.locator(`g.vf-${kind}`).evaluateAll((groups, n) =>
    groups.map((g) => [...g.querySelectorAll("path")].slice(-n || 0).map((p) => p.getAttribute("d")).join(" ")), last);
}

/** How many sharps or flats the key the fixture's bar starts has. */
const KEY_SIZE: Record<number, number> = { 0: 1, 12: 2, 16: 3 };

/**
 * What the pinned signature must show: for each kind, the bar whose own drawing it was
 * copied from (the clef per staff, the others the same bar on both).
 */
async function expectPinned(page: Page, source: { clef: [number, number]; key: number | null; time: number }) {
  const score = page.getByTestId("score").locator("svg:not(.highlights)");
  const bars = score.locator("g.vf-measure");
  const pinned = page.getByTestId("signature").locator("svg:not([hidden])");
  const wanted = [
    ["clef", [source.clef[0], BARS + source.clef[1]]],
    ...(source.key === null ? [] : [["keysignature", [source.key, BARS + source.key]]] as const),
    ["timesignature", [source.time, BARS + source.time]],
  ] as const;
  for (const [kind, [first, second]] of wanted) {
    // The bars of a staff's line are listed in order, the second staff's after the first's.
    // The pinned key leaves out the naturals cancelling the key before (bar 13 has one).
    const last = kind === "keysignature" ? KEY_SIZE[first]! : 0;
    const own = [...(await shapes(bars.nth(first), kind, last)).slice(-1), ...(await shapes(bars.nth(second), kind, last)).slice(-1)];
    expect(own).toHaveLength(2);
    expect(await shapes(pinned, kind), `${kind} from bars ${first + 1} and ${second - BARS + 1}`).toEqual(own);
  }
  // Every sign is really drawn: OSMD also draws invisible (fully transparent) clefs at the end of a bar.
  const fills = await pinned.locator("g path").evaluateAll((paths) => paths.map((p) => p.getAttribute("fill")));
  expect(fills.filter((f) => /^#[0-9a-f]{6}00$/i.test(f ?? ""))).toEqual([]);
  // Each staff has its clef, key and time signature (here, 2 staves); a key of no sharps or flats pins none.
  for (const kind of ["clef", "keysignature", "timesignature"] as const) {
    expect(await pinned.locator(`g.vf-${kind}`).count(), kind).toBe(kind === "keysignature" && source.key === null ? 0 : 2);
  }
}

test("the clef, key and time signature in force stay at the left edge as the line slides", async ({ page }) => {
  await page.goto("/c/public/merkinnat");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  const score = page.getByTestId("score");
  await expect(score).toHaveAttribute("data-widths", /\d/);
  const pinned = page.getByTestId("signature");
  const progress = page.locator("input.progress");
  const clef = score.locator("svg:not(.highlights) g.vf-clef").first();
  const leftOf = (locator: ReturnType<Page["locator"]>) => locator.evaluate((el) => el.getBoundingClientRect().left);

  // At the start the line's own signs are on screen, so nothing is drawn over them.
  await expect(pinned).toBeHidden();
  const startLeft = await leftOf(clef);

  // Just after the start the line has slid a little, but its own signs still reach further
  // right than the pinned ones would: nothing is pinned beside them until they slide under.
  const ownTime = score.locator("svg:not(.highlights) g.vf-timesignature").first();
  let hiddenScrolled = 0;
  let shown = 0;
  for (let i = 0; i <= 40; i++) {
    await progress.fill(String(i / 10));
    // One read, so the line and the pinned signs are from the same frame: they move every frame
    // as the clock settles after the seek, and separate reads raced (1 run in 8 failed).
    const at = await ownTime.evaluate((el) => {
      const box = document.querySelector<HTMLElement>("[data-testid=signature]")!;
      const shownSvg = box.hidden ? null : box.querySelector("svg:not([hidden])");
      const clef = document.querySelector("[data-testid=score] svg:not(.highlights) g.vf-clef")!;
      return { own: el.getBoundingClientRect().right, pinned: shownSvg?.getBoundingClientRect().right ?? null,
        clef: clef.getBoundingClientRect().left };
    });
    if (at.pinned !== null) {
      shown++;
      expect(at.own, `at ${i / 10} s the line's own signs end under the pinned ones`).toBeLessThanOrEqual(at.pinned + 2);
    } else if (at.clef < startLeft - 2) {
      hiddenScrolled++;
    }
  }
  expect(hiddenScrolled, "slid, with the line's own signs still in view and none pinned").toBeGreaterThan(0);
  expect(shown, "pinned once the line's own signs slid under").toBeGreaterThan(0);

  // Bar 7: the first bar's signs, over the line, nearer the edge than the line's own were.
  await progress.fill("12");
  await expect(page.locator(".info-meta")).toContainText("Tahti 7 / 26");
  await expect(pinned).toBeVisible();
  await expectPinned(page, { clef: [0, 0], key: 0, time: 0 });
  const pinnedLeft = await leftOf(pinned.locator("svg:not([hidden]) g.vf-clef").first());
  expect(pinnedLeft).toBeGreaterThan(0);
  expect(pinnedLeft).toBeLessThan(startLeft - 10);
  // ...clear of the marker on the note being sung, with room for the notes just sung between.
  const cursorLeft = await leftOf(page.getByTestId("cursor"));
  const signsRight = await pinned.locator("svg:not([hidden])").evaluate((el) => el.getBoundingClientRect().right);
  expect(signsRight).toBeLessThan(cursorLeft);
  const screen = await page.evaluate(() => window.innerWidth);
  expect(cursorLeft - signsRight).toBeGreaterThan(screen * 0.2);

  // Bar 11, after 3/4 began at bar 9: only the time signature changed.
  await progress.fill("19");
  await expect(page.locator(".info-meta")).toContainText("Tahti 11 / 26");
  await expectPinned(page, { clef: [0, 0], key: 0, time: 8 });

  // Bar 15, after bar 13's two sharps and 4/4: the key and time together.
  await progress.fill("26");
  await expect(page.locator(".info-meta")).toContainText("Tahti 15 / 26");
  await expectPinned(page, { clef: [0, 0], key: 12, time: 12 });
  // Bar 13 draws a natural cancelling the flat before its two sharps; only the sharps stay pinned.
  expect(await score.locator("svg:not(.highlights) g.vf-measure").nth(12).locator("g.vf-keysignature").first().locator("path").count()).toBe(3);
  expect(await pinned.locator("svg:not([hidden]) g.vf-keysignature").first().locator("path").count()).toBe(2);

  // Bar 20, after bar 17's three sharps alone: the key only.
  await progress.fill("36");
  await expect(page.locator(".info-meta")).toContainText("Tahti 20 / 26");
  await expectPinned(page, { clef: [0, 0], key: 16, time: 12 });

  // Bar 23, after the first staff went to the bass clef at bar 21: the clef of that staff only.
  await progress.fill("42");
  await expect(page.locator(".info-meta")).toContainText("Tahti 23 / 26");
  await expectPinned(page, { clef: [19, 0], key: 16, time: 12 });

  // Bar 26, after bar 25 went to C major: its naturals slid by, and no key is pinned.
  await progress.fill("49");
  await expect(page.locator(".info-meta")).toContainText("Tahti 26 / 26");
  expect(await score.locator("svg:not(.highlights) g.vf-measure").nth(24).locator("g.vf-keysignature").first().locator("path").count()).toBe(3);
  await expectPinned(page, { clef: [19, 0], key: null, time: 12 });

  // Back at the start (a repeat or the progress bar): the line's own signs again.
  await progress.fill("0");
  await expect(pinned).toBeHidden();
});

test("the page view draws its own signs on every line, so nothing is pinned", async ({ page }) => {
  await page.goto("/c/public/merkinnat");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  await expect(page.getByTestId("score")).toHaveAttribute("data-widths", /\d/);
  await page.locator("input.progress").fill("19");
  await expect(page.getByTestId("signature")).toBeVisible();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Oma" }).click();
  await expect(page.getByTestId("signature")).toBeHidden();
  await expect(page.getByTestId("signature").locator("svg")).toHaveCount(0);
});

test("at a size where the signs would cover the note being sung, they are left off", async ({ page }) => {
  await page.goto("/c/public/merkinnat");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  const score = page.getByTestId("score");
  await expect(score).toHaveAttribute("data-widths", /\d/);
  const progress = page.locator("input.progress");
  const signature = page.getByTestId("signature");
  await progress.fill("12");
  await expect(signature).toBeVisible();
  // At the first note of bar 7 the sung note sits right of the widest pinned signs by 30 % of
  // the screen, and never nearer the edge than 42 % (signature.ts, playheadAt).
  const expectCursorAt = async (pinnedOn: boolean) => {
    await progress.fill("12");
    await expect(page.locator(".info-meta")).toContainText("Tahti 7 / 26");
    const { centre, left, screen, widest } = await page.evaluate(() => {
      // The score slides inside its scroll box; the playhead is measured from the box's left edge.
      const scroller = document.querySelector<HTMLElement>("[data-testid=score-scroll]")!;
      const box = { left: scroller.getBoundingClientRect().left, width: scroller.clientWidth };
      const cursor = document.querySelector("[data-testid=cursor]")!.getBoundingClientRect();
      return { centre: cursor.left + cursor.width / 2, left: box.left, screen: box.width,
        widest: Number(document.querySelector<HTMLElement>("[data-testid=signature]")!.dataset.widest) };
    });
    const wanted = pinnedOn ? Math.max(screen * 0.42, widest + screen * 0.3) : screen * 0.42;
    expect(Math.abs(centre - left - wanted), `cursor at ${centre - left}, wanted ${wanted}`).toBeLessThan(12);
    await expect(signature).toBeVisible({ visible: pinnedOn });
  };
  await expectCursorAt(true);
  // The biggest size on a phone: the signs are wider than the room left of the cursor.
  await page.getByRole("button", { name: "Säädöt" }).click();
  const bigger = page.getByRole("button", { name: "Suurenna nuottia" });
  let clicks = 0;
  while (await bigger.isEnabled()) { await bigger.click(); clicks++; }
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await expect(score).toHaveAttribute("data-widths", /\d/);
  await page.locator("input.progress").fill("13");
  await expect(page.locator(".info-meta")).toContainText("Tahti 7 / 26");
  await expect(page.getByTestId("signature")).toBeHidden();
  // The line still slides and the cursor is on screen, back at 42 %.
  await expect(page.getByTestId("cursor")).toBeVisible();
  await expectCursorAt(false);
  // Back at the size it started: the signs show again and the cursor moves back beside them.
  await page.getByRole("button", { name: "Säädöt" }).click();
  const smaller = page.getByRole("button", { name: "Pienennä nuottia" });
  for (let i = 0; i < clicks; i++) await smaller.click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await expect(score).toHaveAttribute("data-widths", /\d/);
  await expectCursorAt(true);
});

/**
 * The practice loop's handles stay seen and held at the left edge (review of #163): seeking the
 * loop's start across the pinned signs, they are never drawn over a handle, and the start's
 * handle can be dragged from under where they were.
 */
async function handlesStayClear(page: Page) {
  const progress = page.locator("input.progress");
  await progress.fill("12.2");
  await expect(page.locator(".info-meta")).toContainText("Tahti 7 / 26");
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  const tag = page.getByTestId("loop-tag");
  await expect(tag).toHaveText(/^7–/);
  const handle = page.getByTestId("loop-handle-from");
  const pinned = page.getByTestId("signature").locator("svg:not([hidden])");
  let hiddenOver = 0;
  let shownBeside = 0;
  for (let i = 122; i <= 200; i++) {
    const t = i / 10;
    await progress.fill(String(t));
    await page.waitForTimeout(50);
    const h = (await handle.boundingBox())!;
    const shown = await page.getByTestId("signature").isVisible();
    if (shown) {
      const right = await pinned.evaluate((el) => el.getBoundingClientRect().right);
      // Drawn only where the handle is clear of them.
      expect(h.x >= right || h.x + h.width <= 0, `at ${t.toFixed(1)} s the signs cover the handle`).toBe(true);
      shownBeside++;
    } else if (h.x < 130 && h.x + h.width > 0) {
      hiddenOver++;
    }
  }
  // The walk went both ways: the handle passed under where the signs are, and they came back.
  expect(hiddenOver).toBeGreaterThan(0);
  expect(shownBeside).toBeGreaterThan(0);

  // With the handle at the left edge, under where the signs were, it is what a press takes.
  let atEdge = false;
  for (let i = 122; i <= 200 && !atEdge; i++) {
    await progress.fill(String(i / 10));
    await page.waitForTimeout(50);
    const h = (await handle.boundingBox())!;
    // Under where the signs sit (about 58 px wide on this phone).
    atEdge = h.x + h.width / 2 > 10 && h.x + h.width / 2 < 50;
  }
  expect(atEdge, "the handle reached the left edge").toBe(true);
  await expect(page.getByTestId("signature")).toBeHidden();
  const h = (await handle.boundingBox())!;
  const at = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".loop-handle"), at)).toBe(true);
  // Dragged right, a bar or so: the loop starts later.
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 320, at.y, { steps: 10 });
  await page.mouse.up();
  await expect(tag).not.toHaveText(/^7–/);
}

test("the loop's handles are never under the pinned signs, and drag from the left edge", async ({ page }) => {
  await page.goto("/c/public/merkinnat");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  await expect(page.getByTestId("score")).toHaveAttribute("data-widths", /\d/);
  await handlesStayClear(page);
});

// Firefox on Android slides the line as picture pieces (slide.ts); the pinned signs are
// their own small drawing over those, so they hold there too.
test.describe("Firefox on Android", () => {
  test.use({ userAgent: "Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0" });

  test("the signs are pinned over the moving picture pieces", async ({ page }) => {
    await page.goto("/c/public/merkinnat");
    await choosePartIfAsked(page, "Tenori");
    await page.getByRole("button", { name: "Selvä" }).click();
    await expect(page.locator(".score-pieces canvas").first()).toBeVisible();
    await page.locator("input.progress").fill("42");
    await expect(page.locator(".info-meta")).toContainText("Tahti 23 / 26");
    await expectPinned(page, { clef: [19, 0], key: 16, time: 12 });
  });

  test("the loop's handles are never under the pinned signs over the pieces either", async ({ page }) => {
    await page.goto("/c/public/merkinnat");
    await choosePartIfAsked(page, "Tenori");
    await page.getByRole("button", { name: "Selvä" }).click();
    await expect(page.locator(".score-pieces canvas").first()).toBeVisible();
    await handlesStayClear(page);
  });
});
