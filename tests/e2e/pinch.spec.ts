import { expect, test, type Page } from "@playwright/test";
import { choosePartIfAsked } from "./helpers";

/** The note size Säädöt shows, in percent. */
async function scoreSize(page: Page): Promise<number> {
  await page.getByRole("button", { name: "Säädöt" }).click();
  const group = page.getByRole("group", { name: "Nuotin koko" });
  const size = Number((await group.innerText()).match(/(\d+) %/)?.[1]);
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  return size;
}

const drawnWidth = (page: Page) =>
  page.getByTestId("score").locator("svg").first().evaluate((svg) => svg.getBoundingClientRect().width);

async function openSong(page: Page) {
  await page.goto("/c/public/esittely");
  await choosePartIfAsked(page, "Tenori");
  await expect(page.getByTestId("score").locator("svg").first()).toBeVisible();
}

/**
 * Two fingers on the score, from `from` px apart to `to`, as a phone sends them;
 * `hold` ms still halfway, as a singer pausing mid-pinch does.
 */
async function pinch(page: Page, from: number, to: number, hold = 0) {
  const cdp = await page.context().newCDPSession(page);
  const box = (await page.getByTestId("score-scroll").boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 3;
  const fingers = (gap: number) => [{ x: cx - gap / 2, y: cy, id: 1 }, { x: cx + gap / 2, y: cy, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(from) });
  for (let i = 1; i <= 8; i++) {
    if (i === 5 && hold) await page.waitForTimeout(hold);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(from + ((to - from) * i) / 8) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test.describe("pinch zoom (#151)", () => {
  test("two fingers on the score change the note size smoothly and it is kept", async ({ page }) => {
    await openSong(page);
    const before = await drawnWidth(page);
    await pinch(page, 100, 150);
    // Spreading the fingers by half again makes the notes half again as big.
    expect(await scoreSize(page)).toBe(150);
    expect(await drawnWidth(page)).toBeGreaterThan(before * 1.4);
    // A pinch is not a tap: the song did not start.
    await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("stemmanauhat:zoom"))).toBe("1.5");

    // The page's own zoom stays off (#92): the size is the score's, not the page's.
    expect(await page.locator('meta[name="viewport"]').getAttribute("content")).toMatch(/user-scalable=no/);

    // In the "Oma" page view too, and never past the −/+ buttons' smallest size.
    await page.getByRole("button", { name: "Säädöt" }).click();
    await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Oma" }).click();
    await page.getByRole("button", { name: "Sulje säädöt" }).click();
    // Held still past the page lines' re-wrap (400 ms): they wait for the fingers to lift,
    // or the rest of the pinch would go to a drawing no longer on the page.
    await pinch(page, 200, 20, 700);
    expect(await scoreSize(page)).toBe(30);
    // The smallest size is kept for the next opening too (eeron-omat-taskit#345).
    await page.reload();
    await expect(page.getByTestId("score").locator("svg").first()).toBeVisible();
    expect(await scoreSize(page)).toBe(30);

    // The −/+ buttons go on from there.
    await page.getByRole("button", { name: "Säädöt" }).click();
    await page.getByRole("button", { name: "Suurenna nuottia" }).click();
    await expect(page.getByRole("group", { name: "Nuotin koko" })).toContainText("40 %");
  });

  test("a trackpad pinches with Ctrl+wheel and swipes through the song; Space plays and pauses", async ({ page }) => {
    await openSong(page);
    const box = (await page.getByTestId("score-scroll").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);

    // A trackpad pinch out is Ctrl with the wheel going up.
    await page.keyboard.down("Control");
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -10);
    await page.keyboard.up("Control");
    // (Chromium hands on less of a Ctrl+wheel than it is sent, so only the direction is checked.)
    await expect.poll(() => page.evaluate(() => Number(localStorage.getItem("stemmanauhat:zoom")))).toBeGreaterThan(1.05);
    const pinched = await page.evaluate(() => Number(localStorage.getItem("stemmanauhat:zoom")));
    expect(await scoreSize(page)).toBe(Math.round(pinched * 100));

    // A two-finger swipe to the left moves on through the song, like dragging the score.
    await expect(page.getByTestId("time")).toHaveText("0:00");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(80, 0);
    await expect(page.getByTestId("time")).not.toHaveText("0:00");
    await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();

    // Space plays and pauses, even with a button last clicked holding the focus.
    await page.getByRole("button", { name: "Säädöt" }).click();
    await page.getByRole("button", { name: "Sulje säädöt" }).click();
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
    // Säädöt stayed shut: Space did not press the button last clicked.
    await expect(page.getByRole("button", { name: "Sulje säädöt" })).toHaveCount(0);
    // In the open Säädöt sheet, Space is its buttons' own: it presses "+", it does not play.
    await page.getByRole("button", { name: "Säädöt" }).click();
    await page.getByRole("button", { name: "Suurenna nuottia" }).focus();
    const size = await page.getByRole("group", { name: "Nuotin koko" }).innerText();
    await page.keyboard.press("Space");
    await expect(page.getByRole("group", { name: "Nuotin koko" })).not.toHaveText(size);
    await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
  });

  test("Safari's pinch lasts until its gestureend; Space waits for panels; a swipe moves the playing song", async ({ page }) => {
    await page.goto("/c/public/esittely");
    await expect(page.getByTestId("score").locator("svg").first()).toBeVisible();
    // The part picker asks first: Space there is not "play", wherever the focus is.
    const picker = page.getByRole("dialog", { name: "Valitse oma stemma" });
    if (await picker.count()) {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("Space");
      await page.waitForTimeout(300);
      await expect(page.getByRole("button", { name: "Tauko" })).toHaveCount(0);
      await picker.getByRole("button", { name: "Tenori", exact: true }).click();
    }

    // Safari on a Mac sends gesture events, with the end said out loud: in the "Oma" page view
    // the pinch rests past the re-wrap (400 ms) and still holds until gestureend.
    await page.getByRole("button", { name: "Säädöt" }).click();
    await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Oma" }).click();
    await page.getByRole("button", { name: "Sulje säädöt" }).click();
    const gesture = (type: string, scale: number) =>
      page.getByTestId("score-scroll").evaluate((el, [type, scale]) => {
        el.dispatchEvent(Object.assign(new Event(type as string, { bubbles: true, cancelable: true }), { scale }));
      }, [type, scale] as const);
    await gesture("gesturestart", 1);
    await gesture("gesturechange", 1.2);
    await page.waitForTimeout(700);
    await expect(page.locator(".pinch-size")).toBeVisible();
    await gesture("gesturechange", 1.3);
    await gesture("gestureend", 1.3);
    await expect(page.locator(".pinch-size")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("stemmanauhat:zoom"))).toBe("1.3");

    // Playing, a swipe moves the song on as it plays, like the progress bar: it never pauses.
    // Swipes move through the song in the one-line view ("Kaikki") only.
    await page.getByRole("button", { name: "Säädöt" }).click();
    await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Kaikki" }).click();
    await page.getByRole("button", { name: "Sulje säädöt" }).click();
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Tauko" })).toHaveAttribute("data-sounding", "1", { timeout: 10_000 });
    const position = () => page.locator("input.progress").evaluate((input: HTMLInputElement) => Number(input.value));
    const before = await position();
    const during = await page.getByTestId("score-scroll").evaluate(async (el) => {
      for (let i = 0; i < 4; i++) {
        el.dispatchEvent(new WheelEvent("wheel", { deltaX: 15, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 30));
      }
      return document.querySelector("button.play")?.getAttribute("aria-label");
    });
    expect(during).toBe("Tauko");
    await page.waitForTimeout(300);
    // It jumped ahead by more than the playing alone, and plays on with sound.
    expect(await position()).toBeGreaterThan(before + 0.6);
    await expect(page.getByRole("button", { name: "Tauko" })).toHaveAttribute("data-sounding", "1");
    // A gentle swipe: a step, then a tiny one inside the same 100 ms batch. The batch's jump is
    // measured from where the music has played on to, so it never pulls the song back. Every jump
    // tells the lock screen its exact place, so those places are the jumps.
    const jumps = await page.getByTestId("score-scroll").evaluate(async (el) => {
      const places: number[] = [];
      const set = navigator.mediaSession.setPositionState.bind(navigator.mediaSession);
      navigator.mediaSession.setPositionState = (p) => { if (p?.position !== undefined) places.push(p.position); set(p); };
      const wheel = (dx: number) => el.dispatchEvent(new WheelEvent("wheel", { deltaX: dx, bubbles: true, cancelable: true }));
      wheel(20);
      await new Promise((r) => setTimeout(r, 20));
      wheel(1);
      await new Promise((r) => setTimeout(r, 160));
      navigator.mediaSession.setPositionState = set;
      return places;
    });
    expect(jumps.length).toBeGreaterThanOrEqual(2);
    // The music played on about 0.1 s between the two jumps; the second is past that, not behind it.
    expect(jumps[jumps.length - 1]! - jumps[0]!).toBeGreaterThan(0.05);
    // Space right after the swipe pauses, and it stays paused.
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
    const at = await page.getByTestId("time").innerText();
    await page.waitForTimeout(600);
    await expect(page.getByTestId("time")).toHaveText(at);
    // Paused, a swipe moves the place and stays paused.
    const paused = await position();
    await page.getByTestId("score-scroll").evaluate((el) =>
      el.dispatchEvent(new WheelEvent("wheel", { deltaX: -40, bubbles: true, cancelable: true })));
    await page.waitForTimeout(300);
    expect(await position()).toBeLessThan(paused - 0.1);
    await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();

    // With Säädöt open, Space is the sheet's even with the focus left on the page.
    await page.getByRole("button", { name: "Säädöt" }).click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Space");
    await page.waitForTimeout(300);
    await expect(page.getByRole("button", { name: "Tauko" })).toHaveCount(0);
  });

  test("a long held drag while playing is not counted as listening (review of #154)", async ({ page }) => {
    // Every usage event the page sends, as it sends them.
    await page.addInitScript(() => {
      const w = window as unknown as { sent: { name: string; seconds?: number }[] };
      w.sent = [];
      navigator.sendBeacon = (_url, body) => { w.sent.push(JSON.parse(String(body))); return true; };
    });
    await openSong(page);
    const box = (await page.getByTestId("score-scroll").boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 3;
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
    // The singer grabs the score at once and holds it 4 s, past a listen's 3 s, then lets go
    // and pauses: well under 3 s of sound in all.
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(x + i * 3, y);
    await page.waitForTimeout(4_000);
    await page.mouse.up();
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
    await page.waitForTimeout(300);
    const listens = await page.evaluate(() =>
      (window as unknown as { sent: { name: string; seconds?: number }[] }).sent.filter((e) => e.name === "listen"));
    expect(listens).toEqual([]);
  });
});
