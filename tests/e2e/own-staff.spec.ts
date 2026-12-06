import { expect, test, type Page } from "@playwright/test";
import { choosePartIfAsked } from "./helpers";

/**
 * Your own staff and its lyrics stay on screen in "Kaikki" when the staves do not all fit
 * (eeron-omat-taskit#345): a phone held sideways, a four-staff song with lyrics, Basso 1
 * (the third staff) as your part, at a size where the line is taller than the screen.
 */
const PARTS = ["Tenori 1", "Tenori 2", "Basso 1", "Basso 2"].map((name) => ({ name }));

test.use({ viewport: { width: 915, height: 412 } });

async function open(page: Page, zoom: number) {
  // The seeded row lists two parts; this score has four, as a TTBB song's row would.
  await page.route("**/api/songs/public/pitkat-tavut", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), parts: PARTS } });
  });
  await page.addInitScript((z) => localStorage.setItem("stemmanauhat:zoom", String(z)), zoom);
  await page.goto("/c/public/pitkat-tavut");
  await choosePartIfAsked(page, "Basso 1");
  await page.waitForTimeout(500);
}

/** Where the screen's score area is, the line's height, and the third staff's notes and lyrics now on screen. */
function measure(page: Page) {
  return page.evaluate(() => {
    const box = document.querySelector("[data-testid=score-scroll]")!.getBoundingClientRect();
    const svg = document.querySelector("[data-testid=score] svg:not(.highlights)")!;
    const onScreen = (r: DOMRect) => r.right > box.left && r.left < box.right;
    const notes = [...svg.querySelectorAll("g.vf-stavenote")].map((n) => n.getBoundingClientRect()).filter(onScreen);
    // Four rows of notes, one per staff: split at the three biggest gaps between note middles.
    const mids = [...new Set(notes.map((r) => Math.round((r.top + r.bottom) / 2)))].sort((a, b) => a - b);
    const gaps = mids.slice(1).map((m, i) => ({ at: (m + mids[i]!) / 2, size: m - mids[i]! }))
      .sort((a, b) => b.size - a.size).slice(0, 3).map((g) => g.at).sort((a, b) => a - b);
    const row = (r: DOMRect) => gaps.filter((g) => (r.top + r.bottom) / 2 > g).length;
    const mine = notes.filter((r) => row(r) === 2);
    const below = notes.filter((r) => row(r) === 3);
    const top = Math.min(...mine.map((r) => r.top));
    const bottom = Math.max(...mine.map((r) => r.bottom));
    const next = Math.min(...below.map((r) => r.top));
    // The lyrics sung under your staff: text between its notes and the next staff's.
    const lyrics = [...svg.querySelectorAll("text")].map((t) => t.getBoundingClientRect())
      .filter((r) => onScreen(r) && r.top >= bottom - 2 && r.bottom <= next);
    return {
      boxTop: box.top, boxBottom: box.bottom, line: svg.getBoundingClientRect().height,
      top, bottom, mine: mine.length, lyricsTop: Math.min(...lyrics.map((r) => r.top)),
      lyricsBottom: Math.max(...lyrics.map((r) => r.bottom)), lyrics: lyrics.length,
    };
  });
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

test("a lower staff and its lyrics stay on screen when the line does not fit, also mid-pinch", async ({ page }) => {
  await open(page, 1.3);
  let m = await measure(page);
  expect(m.line).toBeGreaterThan(m.boxBottom - m.boxTop);
  expect(m.mine).toBeGreaterThan(0);
  expect(m.lyrics).toBeGreaterThan(0);
  expect(m.top).toBeGreaterThanOrEqual(m.boxTop);
  expect(m.lyricsBottom).toBeLessThanOrEqual(m.boxBottom);

  // Pinching bigger, before the fingers lift, the line already keeps your staff in view.
  const lift = await pinchStart(page, 100, 140);
  await page.waitForTimeout(200);
  m = await measure(page);
  expect(m.line).toBeGreaterThan(m.boxBottom - m.boxTop);
  expect(m.top).toBeGreaterThanOrEqual(m.boxTop);
  expect(m.bottom).toBeLessThanOrEqual(m.boxBottom);
  await lift();
});

test("a staff with its lyrics taller than the screen keeps its top in view", async ({ page }) => {
  await open(page, 2);
  const m = await measure(page);
  expect(m.mine).toBeGreaterThan(0);
  // Its notes start within the screen, near its top: not centred past them.
  expect(m.top).toBeGreaterThanOrEqual(m.boxTop);
  expect(m.top).toBeLessThan(m.boxTop + (m.boxBottom - m.boxTop) / 2);
  expect(m.bottom).toBeLessThanOrEqual(m.boxBottom);
});
