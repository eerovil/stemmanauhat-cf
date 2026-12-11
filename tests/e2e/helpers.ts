import { expect, type Page, type Route } from "@playwright/test";

export const PASSPHRASE = "testilinkki-jm";

/** Signs in through the fake Google, starting from a page that needs it. */
export async function signInAs(page: Page, path: string, email: string) {
  await page.goto(path);
  await expect(page).toHaveURL(/\/signin\?/);
  await page.getByRole("link", { name: "Kirjaudu Google-tilillä" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

/**
 * The score as shown: the drawing, or on Firefox for Android the moving picture
 * pieces cut from it (player/slide.ts), with the drawing hidden.
 */
export function shownScore(page: Page) {
  return page.locator("[data-testid=score] svg:not(.highlights), .score-pieces canvas").filter({ visible: true }).first();
}

/** Plays from the start and checks the time and the cursor both move. */
export async function playAndSeeCursorMove(page: Page) {
  await expect(shownScore(page)).toBeVisible();
  const cursor = page.getByTestId("cursor");
  await expect(cursor).toHaveAttribute("data-measure", "0");
  const before = await cursor.evaluate((el) => (el as HTMLElement).style.transform);

  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByRole("button", { name: "Tauko" })).toBeVisible();
  await expect(page.getByTestId("time")).not.toHaveText("0:00", { timeout: 10_000 });
  await expect(cursor).not.toHaveAttribute("data-measure", "0", { timeout: 10_000 });
  const after = await cursor.evaluate((el) => (el as HTMLElement).style.transform);
  expect(after).not.toBe(before);
  // The sounding notes light up as in the videos: your part full blue, the other lighter.
  // (On Firefox for Android the lit notes move with the line, outside the score element.)
  await expect(page.locator(".score .lit-focus, .movers .lit-focus").first()).toBeAttached();
  await expect(page.locator(".score .lit-other, .movers .lit-other").first()).toBeAttached();
  const colours = await page.evaluate(() => {
    const fill = (selector: string) => {
      const path = document.querySelector(`.score ${selector} path, .movers ${selector} path`);
      return path ? getComputedStyle(path).fill : null;
    };
    return { focus: fill(".lit-focus"), other: fill(".lit-other") };
  });
  expect(colours).toEqual({ focus: "rgb(42, 95, 171)", other: "rgb(159, 183, 218)" });
  // Sound is really reaching the speakers: the player's level meter, after the limiter.
  await expect(page.getByRole("button", { name: "Tauko" })).toHaveAttribute("data-sounding", "1", { timeout: 10_000 });
}

/** A fetch from inside the page, so it carries the page's own cookies. */
export async function fetchIn(page: Page, url: string, headers: Record<string, string> = {}) {
  return page.evaluate(async ([u, h]) => {
    const r = await fetch(u, { headers: h, redirect: "manual" });
    const body = await r.arrayBuffer();
    return {
      status: r.status,
      length: body.byteLength,
      range: r.headers.get("Content-Range"),
      type: r.headers.get("Content-Type"),
    };
  }, [url, headers] as const);
}

/** Answers the first-time "Mikä on sinun stemmasi?" question, if it is asked. */
export async function choosePartIfAsked(page: Page, part: string) {
  const dialog = page.getByRole("dialog", { name: "Valitse oma stemma" });
  await expect(shownScore(page)).toBeVisible();
  if (await dialog.count()) await dialog.getByRole("button", { name: part, exact: true }).click();
}

/** The gain each part plays at, in part order, as the player reports them. */
export function gains(page: Page) {
  return page.locator(".dock");
}

/** Answers a song's row with its parts sung by two voices, as a mixed choir's are (#102): LYSE the first, REMY the rest. */
export async function mixedVoices(route: Route) {
  const response = await route.fetch();
  const song = await response.json();
  song.parts = song.parts.map((p: object, i: number) => ({ ...p, voice: i === 0 ? "LYSE" : "REMY" }));
  await route.fulfill({ response, json: song });
}

/** Serves a song's info without its saved bar widths (#137), so the page widens its bars from scratch. */
export async function withoutSavedWidths(page: Page, songApi: string) {
  await page.route(`**${songApi}`, async (route) => {
    const response = await route.fetch();
    const song = await response.json();
    await route.fulfill({ response, json: { ...song, layouts: {} } });
  });
}

/** A finger held still on the screen for `ms`, as a real touch (pointerType "touch"). */
export async function hold(page: Page, x: number, y: number, ms = 700) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await page.waitForTimeout(ms);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** The song list's button that shows the picked setlist and opens the panel of them. */
export const setlistButton = (page: Page) => page.getByRole("button", { name: /^Setlista: / });

/** Picks a setlist, or "Kaikki kappaleet", from the panel. */
export async function pickSetlist(page: Page, name: string) {
  await setlistButton(page).click();
  const panel = page.getByRole("dialog", { name: "Setlistat" });
  await panel.locator("li button", { has: page.getByText(name, { exact: true }) }).first().click();
  await expect(panel).toBeHidden();
}
