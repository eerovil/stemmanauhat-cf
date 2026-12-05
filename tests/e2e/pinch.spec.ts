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
    expect(await scoreSize(page)).toBe(50);

    // The −/+ buttons go on from there.
    await page.getByRole("button", { name: "Säädöt" }).click();
    await page.getByRole("button", { name: "Suurenna nuottia" }).click();
    await expect(page.getByRole("group", { name: "Nuotin koko" })).toContainText("60 %");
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
});
