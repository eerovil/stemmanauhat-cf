import { expect, test, type Page } from "@playwright/test";
import { choosePartIfAsked } from "./helpers";

/**
 * Your own staff and its lyrics stay on screen in "Kaikki" when the staves do not all fit
 * (eeron-omat-taskit#345): a phone held sideways, a four-staff song, Basso 1 (the third
 * staff) as your part with four verses of lyrics under it, at sizes where the line is taller
 * than the screen.
 */
const PARTS = ["Tenori 1", "Tenori 2", "Basso 1", "Basso 2"].map((name) => ({ name }));

test.use({ viewport: { width: 915, height: 412 } });

/** Basso 1's lyrics sung four times: three more verse rows under each first-verse syllable. */
function fourVerses(xml: string): string {
  const from = xml.indexOf('<part id="P3">');
  const to = xml.indexOf("</part>", from);
  const part = xml.slice(from, to).replace(/<lyric number="1">(.*?)<\/lyric>/g,
    (whole, inner: string) => whole + [2, 3, 4].map((n) => `<lyric number="${n}">${inner}</lyric>`).join(""));
  return xml.slice(0, from) + part + xml.slice(to);
}

async function open(page: Page, zoom: number) {
  // The seeded row lists two parts; this score has four, as a TTBB song's row would.
  await page.route("**/api/songs/public/pitkat-tavut", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), parts: PARTS } });
  });
  await page.route("**/pitkat-tavut/**/score.musicxml", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: fourVerses(await response.text()) });
  });
  await page.addInitScript((z) => localStorage.setItem("stemmanauhat:zoom", String(z)), zoom);
  await page.goto("/c/public/pitkat-tavut");
  await choosePartIfAsked(page, "Basso 1");
  await page.waitForTimeout(500);
}

/**
 * Where the screen's score area is, the line's height, the third staff's notes, its lyric
 * rows, and its span as the player counts it: from 3 staff spaces above its top line down
 * to the same place above the next staff (src/client/player/score.ts, vertical.ts).
 */
function measure(page: Page, staff = 2) {
  return page.evaluate((staff) => {
    const box = document.querySelector("[data-testid=score-scroll]")!.getBoundingClientRect();
    const svg = document.querySelector("[data-testid=score] svg:not(.highlights)")!;
    const onScreen = (r: DOMRect) => r.right > box.left && r.left < box.right;
    // Each bar of each staff is a group whose flat, wide paths are its five staff lines.
    const staves = [...svg.querySelectorAll("g.vf-measure")].flatMap((g) => {
      const lines = [...g.querySelectorAll(":scope > path")].map((l) => l.getBoundingClientRect())
        .filter((r) => onScreen(r) && r.height < 2 && r.width > 10).map((r) => r.top);
      return lines.length >= 5 ? [{ top: Math.min(...lines), height: Math.max(...lines) - Math.min(...lines) }] : [];
    });
    const rows: { top: number; height: number }[] = [];
    for (const r of staves.sort((a, b) => a.top - b.top)) {
      if (!rows.length || r.top - rows[rows.length - 1]!.top > 5) rows.push(r);
    }
    const space = rows[0] ? rows[0].height / 4 : 0;
    const spanTop = (rows[staff]?.top ?? NaN) - 3 * space;
    const spanBottom = (rows[staff + 1]?.top ?? NaN) - 3 * space;
    const inRow = (r: DOMRect, i: number) => (r.top + r.bottom) / 2 > (rows[i]?.top ?? Infinity) - 3 * space
      && (r.top + r.bottom) / 2 < (rows[i + 1]?.top ?? Infinity) - 3 * space;
    const mine = [...svg.querySelectorAll("g.vf-stavenote")].map((n) => n.getBoundingClientRect())
      .filter((r) => onScreen(r) && inRow(r, staff));
    const top = Math.min(...mine.map((r) => r.top));
    const bottom = Math.max(...mine.map((r) => r.bottom));
    // The lyrics sung under your staff: text below its notes, above the next staff's line. The
    // words are a layer of their own over the score (player/words.ts, #206).
    const lyrics = [...svg.querySelectorAll("text"), ...document.querySelectorAll("[data-testid=score] svg.words text")].map((t) => t.getBoundingClientRect())
      .filter((r) => onScreen(r) && r.top >= bottom - 2 && r.bottom <= (rows[staff + 1]?.top ?? Infinity));
    const lyricRows: number[] = [];
    for (const t of lyrics.map((r) => r.top).sort((a, b) => a - b)) {
      if (!lyricRows.length || t - lyricRows[lyricRows.length - 1]! > 5) lyricRows.push(t);
    }
    return {
      boxTop: box.top, boxBottom: box.bottom, boxHeight: box.height, line: svg.getBoundingClientRect().height,
      staves: rows.length, spanTop, spanBottom, top, bottom, mine: mine.length,
      lyricRows: lyricRows.length, lyricsBottom: Math.max(...lyrics.map((r) => r.bottom)),
    };
  }, staff);
}

/** Two fingers on the score as a phone sends them; the fingers stay down until `lift`. */
async function pinchStart(page: Page, from: number, to: number) {
  const cdp = await page.context().newCDPSession(page);
  const box = (await page.getByTestId("score-scroll").boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const fingers = (gap: number) => [{ x: cx - gap / 2, y: cy, id: 1 }, { x: cx + gap / 2, y: cy, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(from) });
  for (let i = 1; i <= 8; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(from + ((to - from) * i) / 8) });
  }
  return () => cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("a lower staff and all its lyric rows stay on screen when the line does not fit, also mid-pinch", async ({ page }) => {
  await open(page, 1);
  let m = await measure(page);
  expect(m.staves).toBe(4);
  expect(m.line).toBeGreaterThan(m.boxHeight);
  expect(m.mine).toBeGreaterThan(0);
  expect(m.lyricRows).toBe(4);
  expect(m.top).toBeGreaterThanOrEqual(m.boxTop);
  expect(m.lyricsBottom).toBeLessThanOrEqual(m.boxBottom);
  const before = m.line;

  // Pinching bigger, before the fingers lift, the size has grown and the line already keeps
  // your staff and all four rows of its lyrics in view: centred, as the span still fits.
  const lift = await pinchStart(page, 100, 120);
  await page.waitForTimeout(200);
  m = await measure(page);
  expect(m.line).toBeGreaterThan(before * 1.1);
  expect(m.spanBottom - m.spanTop).toBeLessThan(m.boxHeight);
  expect(m.lyricRows).toBe(4);
  expect(m.top).toBeGreaterThanOrEqual(m.boxTop);
  expect(m.lyricsBottom).toBeLessThanOrEqual(m.boxBottom);
  await lift();
});

test("a staff with its lyrics taller than the screen has its top at the screen's top", async ({ page }) => {
  // A phone held sideways with less height to spare (browser bars shown), at the biggest size.
  await page.setViewportSize({ width: 915, height: 340 });
  await open(page, 2);
  const m = await measure(page);
  expect(m.staves).toBe(4);
  expect(m.mine).toBeGreaterThan(0);
  // The staff with its four lyric rows is taller than the screen: not centred, its top at the top.
  expect(m.spanBottom - m.spanTop).toBeGreaterThan(m.boxHeight);
  expect(Math.abs(m.spanTop - m.boxTop)).toBeLessThanOrEqual(4);
  expect(m.top).toBeGreaterThanOrEqual(m.boxTop);
  expect(m.bottom).toBeLessThanOrEqual(m.boxBottom);
});

// The score shows before the piano is in (#187): it is placed for your staff then too, and follows a
// part change and a pinch made while the piano still loads (review of #192).
test("your staff is on screen while the piano still loads, also after a part change and a pinch", async ({ page }) => {
  await page.route("**/sound/piano-1.sf3", () => new Promise(() => {})); // never answers
  await open(page, 1);
  await expect(page.getByRole("button", { name: "Soita" })).toBeDisabled();
  let m = await measure(page);
  expect(m.staves).toBe(4);
  expect(m.line).toBeGreaterThan(m.boxHeight);
  expect(m.mine).toBeGreaterThan(0);
  expect(m.top).toBeGreaterThanOrEqual(m.boxTop);
  expect(m.lyricsBottom).toBeLessThanOrEqual(m.boxBottom);

  // Basso 2, the bottom staff.
  await page.getByRole("button", { name: "Vaihda oma stemma" }).click();
  await page.getByRole("dialog", { name: "Valitse oma stemma" }).getByRole("button", { name: "Basso 2", exact: true }).click();
  await page.waitForTimeout(300);
  m = await measure(page, 3);
  expect(m.mine).toBeGreaterThan(0);
  expect(m.top).toBeGreaterThanOrEqual(m.boxTop);
  expect(m.bottom).toBeLessThanOrEqual(m.boxBottom);

  const before = m.line;
  const lift = await pinchStart(page, 100, 120);
  await page.waitForTimeout(200);
  m = await measure(page, 3);
  expect(m.line).toBeGreaterThan(before * 1.1);
  expect(m.top).toBeGreaterThanOrEqual(m.boxTop);
  expect(m.bottom).toBeLessThanOrEqual(m.boxBottom);
  await lift();
  await expect(page.getByRole("button", { name: "Soita" })).toBeDisabled();
});
