import { expect, test } from "@playwright/test";
import { choosePartIfAsked, hold, mixedVoices, shownScore } from "./helpers";

// On a phone held sideways the dock slides away while the song plays, so more staves fit, and
// comes back on any pause (eeron-omat-taskit#346).

test("held sideways, the dock hides while playing and comes back on pause, and the score does not jump", async ({ page }) => {
  await page.setViewportSize({ width: 839, height: 412 });
  await page.goto("/c/public/esittely");
  await choosePartIfAsked(page, "Tenori");
  await expect(shownScore(page)).toBeVisible();
  const dock = page.locator(".dock");
  const box = page.getByTestId("score-scroll");
  const scoreTop = async () => (await shownScore(page).boundingBox())!.y;
  const boxHeight = async () => (await box.boundingBox())!.height;
  await expect(dock).not.toHaveClass(/hidden/);
  const dockHeight = (await dock.boundingBox())!.height;
  const shownBox = await boxHeight();
  const top = await scoreTop();

  await page.getByRole("button", { name: "Soita" }).click();
  await expect(dock).toHaveClass(/hidden/);
  await expect(dock).toHaveAttribute("inert", "");
  // Slid below the screen's edge, and its room went to the score.
  await expect.poll(async () => (await dock.boundingBox())!.y).toBeGreaterThanOrEqual(412);
  await expect.poll(boxHeight).toBeCloseTo(shownBox + dockHeight, 0);
  // A line that fits stays where it was.
  expect(await scoreTop()).toBeCloseTo(top, 0);
  // The thin line on the bottom edge shows the song moving on.
  const mini = page.getByTestId("mini-progress");
  await expect(mini).toBeVisible();
  expect((await mini.boundingBox())!.height).toBe(3);
  await expect.poll(() => mini.evaluate((el) => parseFloat((el as HTMLElement).style.getPropertyValue("--fill")))).toBeGreaterThan(0);

  // A tap on the score pauses, and the dock is back.
  await box.click({ position: { x: 300, y: 100 } });
  await expect(dock).not.toHaveClass(/hidden/);
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
  await expect(mini).toHaveCount(0);
  await expect.poll(boxHeight).toBeCloseTo(shownBox, 0);
  expect(await scoreTop()).toBeCloseTo(top, 0);

  // A tap on the blank room below the line, where the dock was, pauses too.
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(dock).toHaveClass(/hidden/);
  const below = await page.evaluate(() => document.elementFromPoint(300, 395)?.getAttribute("data-testid"));
  expect(below).toBe("score-scroll");
  await page.mouse.click(300, 395);
  await expect(dock).not.toHaveClass(/hidden/);

  // Space plays again; the song's end brings the dock back by itself.
  await page.keyboard.press("Space");
  await expect(dock).toHaveClass(/hidden/);
  await expect(dock).not.toHaveClass(/hidden/, { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
});

test("held upright, or on a tall window, the dock stays while playing", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 839 });
  await page.goto("/c/public/esittely");
  await choosePartIfAsked(page, "Tenori");
  await expect(shownScore(page)).toBeVisible();
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  await expect(page.locator(".dock")).not.toHaveClass(/hidden/);

  // A computer-sized window wider than tall keeps it too; turning to a short one hides it at once.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator(".dock")).not.toHaveClass(/hidden/);
  await page.setViewportSize({ width: 839, height: 412 });
  await expect(page.locator(".dock")).toHaveClass(/hidden/);
});

test("in \"Oma\", a tap on a note pauses while the dock is hidden, and the sung line is kept above the dock", async ({ page }) => {
  await page.setViewportSize({ width: 839, height: 412 });
  await page.goto("/c/public/pitka");
  await choosePartIfAsked(page, "Basso");
  if (await page.getByRole("button", { name: "Selvä" }).isVisible()) await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Oma" }).click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await page.getByRole("button", { name: "Soita" }).click();
  const dock = page.locator(".dock");
  await expect(dock).toHaveClass(/hidden/);
  const note = page.getByTestId("score").locator("svg:not(.highlights) g.vf-stavenote").nth(3);
  const box = (await note.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(dock).not.toHaveClass(/hidden/);
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
  // The cursor (the line being sung) ends above the returned dock.
  await expect.poll(async () => (await page.getByTestId("cursor").boundingBox())!.y
    + (await page.getByTestId("cursor").boundingBox())!.height).toBeLessThanOrEqual((await dock.boundingBox())!.y + 1);
});

test.describe("with a mouse", () => {
  test.use({ hasTouch: false, isMobile: false });
  test("a short computer window keeps the dock while playing", async ({ page }) => {
    await page.setViewportSize({ width: 839, height: 412 });
    await page.goto("/c/public/esittely");
    await choosePartIfAsked(page, "Tenori");
    await expect(shownScore(page)).toBeVisible();
    await page.getByRole("button", { name: "Soita" }).click();
    await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
    await expect(page.locator(".dock")).not.toHaveClass(/hidden/);
  });
});

test("while the singing plays with the dock hidden, its voices' credit stays on screen", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("stemmanauhat:settings", JSON.stringify({ sound: "sung" })));
  await page.route("**/api/songs/public/laulettu", mixedVoices);
  await page.setViewportSize({ width: 839, height: 412 });
  await page.goto("/c/public/laulettu");
  await choosePartIfAsked(page, "Tenori");
  await expect(page.locator(".dock")).toHaveAttribute("data-player", "sung");
  const box = page.getByTestId("score-scroll");
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.locator(".dock")).toHaveClass(/hidden/);
  const credit = page.getByTestId("mini-credit");
  await expect(credit).toHaveText(
    "Tekoälyn laulama · Ääni: LYSE, UTAU French Resources (valshamr); REMY, UTAU French Resources (Hisa!)");
  const strip = (await credit.boundingBox())!;
  const line = (await page.getByTestId("mini-progress").boundingBox())!;
  // The credit sits right on the progress line, and both fit on the screen.
  expect(strip.y + strip.height).toBeCloseTo(line.y, 0);
  expect(line.y + line.height).toBeLessThanOrEqual(412);
  // The strip has its own room: the score's box ends at the credit's top, not over it.
  await expect.poll(async () => { const b = (await box.boundingBox())!; return b.y + b.height; }).toBeCloseTo(strip.y, 0);
  // A tap on the credit, at the bottom edge where the dock was, pauses too: the strips let it through.
  await page.mouse.click(300, Math.round(strip.y + strip.height / 2));
  await expect(page.locator(".dock")).not.toHaveClass(/hidden/);
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
});

test("the piano with the dock hidden shows no credit strip", async ({ page }) => {
  await page.setViewportSize({ width: 839, height: 412 });
  await page.goto("/c/public/esittely");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.locator(".dock")).toHaveClass(/hidden/);
  await expect(page.getByTestId("mini-credit")).toHaveCount(0);
  // Only the thin line, on the bottom edge.
  const line = (await page.getByTestId("mini-progress").boundingBox())!;
  expect(line.y + line.height).toBeCloseTo(412, 0);
  // A tap on that line, on the very bottom edge, pauses.
  await page.mouse.click(300, 411);
  await expect(page.locator(".dock")).not.toHaveClass(/hidden/);
});

test("in \"Oma\" the first-use hint says a tap pauses while the dock is hidden", async ({ page }) => {
  await page.setViewportSize({ width: 839, height: 412 });
  await page.goto("/c/public/pitka");
  await choosePartIfAsked(page, "Basso");
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Oma" }).click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  const hint = page.getByRole("note");
  await expect(hint).toContainText("nuottia: siirry siihen");
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.locator(".dock")).toHaveClass(/hidden/);
  await expect(hint).toContainText("nuottia: soita tai pysäytä");
});

test("in \"Oma\", a tap below a page shorter than the screen pauses", async ({ page }) => {
  await page.setViewportSize({ width: 839, height: 412 });
  await page.goto("/c/public/esittely");
  await choosePartIfAsked(page, "Tenori");
  if (await page.getByRole("button", { name: "Selvä" }).isVisible()) await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Viivastot" }).getByRole("button", { name: "Oma" }).click();
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  // Stands in for a song short enough at a small note size: the page ends well above the bottom edge.
  await page.evaluate(() => { const main = document.querySelector("main")!; main.style.height = "220px"; main.style.overflow = "hidden"; });
  await page.getByRole("button", { name: "Soita" }).click();
  const dock = page.locator(".dock");
  await expect(dock).toHaveClass(/hidden/);
  expect(await page.evaluate(() => document.elementFromPoint(300, 380)?.tagName)).toMatch(/^(BODY|HTML|DIV)$/);
  await page.mouse.click(300, 380);
  await expect(dock).not.toHaveClass(/hidden/);
  await expect(page.getByRole("button", { name: "Soita" })).toBeVisible();
});

test("Säädöt opened from the bar-hold menu while playing sideways closes on its backdrop and plays on", async ({ page }) => {
  await page.setViewportSize({ width: 839, height: 412 });
  await page.goto("/c/public/esittely");
  await choosePartIfAsked(page, "Tenori");
  if (await page.getByRole("button", { name: "Selvä" }).isVisible()) await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Soita" }).click();
  const dock = page.locator(".dock");
  await expect(dock).toHaveClass(/hidden/);
  const box = (await page.getByTestId("score-scroll").boundingBox())!;
  await hold(page, box.x + box.width / 2, box.y + 40);
  const menu = page.getByTestId("press-menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: /Säädöt/ }).click();
  await expect(page.getByRole("button", { name: "Sulje säädöt" })).toBeVisible();
  await expect(dock).not.toHaveClass(/hidden/);
  // A tap on the dimmed score above the sheet closes it; the music plays on and the dock goes again.
  const sheet = (await page.locator(".sheet").boundingBox())!;
  expect(sheet.y).toBeGreaterThan(4);
  expect(await page.evaluate((y) => document.elementFromPoint(400, y)?.className, sheet.y / 2)).toBe("backdrop");
  await page.mouse.click(400, sheet.y / 2);
  await expect(page.getByRole("button", { name: "Sulje säädöt" })).toHaveCount(0);
  await expect(dock).toHaveClass(/hidden/);
});
