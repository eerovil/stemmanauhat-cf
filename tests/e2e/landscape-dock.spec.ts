import { expect, test } from "@playwright/test";
import { choosePartIfAsked, shownScore } from "./helpers";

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
