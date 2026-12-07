import { type Browser, expect, type Page, test } from "@playwright/test";
import { linkKeep } from "../../src/worker/links";
import { sessionCookie } from "../../src/worker/session";
import { choosePartIfAsked, fetchIn, PASSPHRASE, signInAs } from "./helpers";

// Link access is kept in the device's own storage as well as in the cookie (#153):
// a browser that loses the cookie still gets back into the choir without the link.

const KEEP_KEY = "stemmanauhat:link-keep";
const SECRET = "test-session-secret-not-real"; // playwright.config.ts

async function joinJm(page: import("@playwright/test").Page) {
  await page.goto(`/?user=jm&passphrase=${PASSPHRASE}`);
  await expect(page.getByRole("heading", { name: "Joensuun Mieslaulajat" })).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), KEEP_KEY)).not.toBeNull();
}

/** submit() skips the app's own submit handler, as a tab still running an older app would. */
async function signOut(page: import("@playwright/test").Page) {
  await page.evaluate(`(() => {
    const form = document.createElement("form");
    form.method = "post";
    form.action = "/auth/logout";
    document.body.appendChild(form);
    form.submit();
  })()`);
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
  await page.waitForLoadState("load");
}

const stored = (page: import("@playwright/test").Page) =>
  page.evaluate((key) => localStorage.getItem(key), KEEP_KEY);

/** A copy's link generation, read from its signed payload. */
function generationOf(token: string): number {
  const payload = token.slice(0, token.indexOf(".")).replace(/-/g, "+").replace(/_/g, "/");
  return (JSON.parse(Buffer.from(payload, "base64").toString()) as { generation: number }).generation;
}

/**
 * Holds the Worker's answers to `glob` back from the page until `release`. `answer` is the first
 * one's body, there as soon as the Worker has answered, so a test knows what the held answer
 * carries before it changes anything.
 */
async function holdAnswer(page: Page, glob: string) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let answered!: (body: { keep?: Record<string, string>; restored?: string[]; refused?: number[] }) => void;
  const answer = new Promise<Parameters<typeof answered>[0]>((resolve) => { answered = resolve; });
  await page.route(glob, async (route) => {
    const response = await route.fetch();
    answered(await response.json());
    await held;
    await route.fulfill({ response });
  });
  return { answer, release };
}

test("a link user whose cookie is lost gets back in from the front page", async ({ page, context }) => {
  const events: { name: string; choir: string }[] = [];
  await page.route("**/api/events", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}") as { name: string; choir: string };
    events.push({ name: body.name, choir: body.choir });
    await route.continue();
  });
  await page.goto(`/?user=jm&passphrase=${PASSPHRASE}`);
  await expect(page).toHaveURL(/\/c\/jm$/);
  await expect(page.getByRole("heading", { name: "Joensuun Mieslaulajat" })).toBeVisible();
  await expect.poll(() => page.evaluate((key) => Object.keys(JSON.parse(localStorage.getItem(key) ?? "{}")), KEEP_KEY))
    .toEqual(["jm"]);

  await context.clearCookies();
  expect((await fetchIn(page, "/api/songs?choir=jm")).status).toBe(401);

  // The address typed by hand: the front page brings the access back and goes on to the choir.
  await page.goto("/");
  await expect(page).toHaveURL(/\/c\/jm$/);
  await expect(page.getByRole("heading", { name: "Joensuun Mieslaulajat" })).toBeVisible();
  expect((await fetchIn(page, "/api/songs?choir=jm")).status).toBe(200);
  await expect.poll(() => events).toContainEqual({ name: "link_restored", choir: "jm" });
});

test("a song address after the cookie is lost goes through sign-in and back to the song", async ({ page, context }) => {
  await page.goto(`/?user=jm&passphrase=${PASSPHRASE}`);
  await expect(page.getByRole("heading", { name: "Joensuun Mieslaulajat" })).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), KEEP_KEY)).not.toBeNull();
  await context.clearCookies();

  await page.goto("/c/jm/kokeilu");
  await expect(page).toHaveURL(/\/c\/jm\/kokeilu$/);
  expect((await fetchIn(page, "/api/songs/jm/kokeilu")).status).toBe(200);
});

test("signing out forgets the kept link too", async ({ page }) => {
  await page.goto(`/?user=jm&passphrase=${PASSPHRASE}`);
  await expect(page.getByRole("heading", { name: "Joensuun Mieslaulajat" })).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), KEEP_KEY)).not.toBeNull();
  // The Worker's landing page forgets the copy even without the app's submit handler.
  await signOut(page);
  await expect.poll(() => stored(page)).toBeNull();
  expect((await fetchIn(page, "/api/songs?choir=jm")).status).toBe(401);
});

test("a kept copy the Worker refuses is forgotten and lets nobody in", async ({ page }) => {
  await page.goto("/signin");
  // Its own look at the stored copies is over before the test plants one, or it races the next page.
  await page.waitForLoadState("networkidle");
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ jm: "eyJrZWVwIjoibGluayJ9.forged" })), KEEP_KEY);
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Kirjaudu Google-tilillä" })).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), KEEP_KEY)).toBeNull();
  expect((await fetchIn(page, "/api/songs?choir=jm")).status).toBe(401);
  // Only JSON: a form posted from another site cannot reach it.
  expect((await page.request.post("/auth/restore", { form: { keep: "x" } })).status()).toBe(403);
});

test("the sign-in page keeps a copy the cookie still holds", async ({ page }) => {
  await page.goto(`/?user=jm&passphrase=${PASSPHRASE}`);
  await expect(page.getByRole("heading", { name: "Joensuun Mieslaulajat" })).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), KEEP_KEY)).not.toBeNull();
  // A failed Google sign-in lands here with the link cookie still in place.
  await page.goto("/signin?error=failed");
  await expect(page.getByRole("link", { name: "Kirjaudu Google-tilillä" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await page.evaluate((key) => Object.keys(JSON.parse(localStorage.getItem(key) ?? "{}")), KEEP_KEY)).toEqual(["jm"]);
});

test("a sign-out in another tab wins over a restore still on its way", async ({ page, context }) => {
  await joinJm(page);
  await context.clearCookies();
  // This tab's restore is held back until the other tab has signed out.
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/auth/restore", async (route) => { await held; await route.continue(); });
  const restoring = page.waitForRequest("**/auth/restore");
  await page.goto("/");
  await restoring;

  const other = await context.newPage();
  // The other tab brings the access back for itself, then signs out.
  await other.goto("/");
  await expect(other.getByRole("heading", { name: "Joensuun Mieslaulajat" })).toBeVisible();
  await signOut(other);
  await expect.poll(() => stored(other)).toBeNull();

  const restored = page.waitForResponse("**/auth/restore");
  release();
  await restored;
  await page.waitForLoadState("networkidle");
  expect(await stored(page)).toBeNull();
  expect((await fetchIn(page, "/api/songs?choir=jm")).status).toBe(401);
  await expect(page).not.toHaveURL(/\/c\/jm/);
});

test("an address carrying ?out=1 does not forget the kept link", async ({ page }) => {
  await joinJm(page);
  await page.goto("/c/jm?out=1");
  await expect(page.getByRole("heading", { name: "Joensuun Mieslaulajat" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await stored(page)).not.toBeNull();
});

test("a copy brought back is renewed, also on a page that does not reload", async ({ page, context }) => {
  await joinJm(page);
  // A copy about to run out, as an old visit would have left it (jm's link is generation 1 in the seed).
  // It was made after a sign-out (`since` set); the browser has since lost every cookie, the sign-out
  // time's too, so the renewed copy carries `since` 0 and must still replace it.
  const old = await linkKeep(SECRET, "jm", 1, Date.now() - 86_400_000, Math.floor(Date.now() / 1000) + 120);
  await page.evaluate(([key, value]) => localStorage.setItem(key!, JSON.stringify({ jm: value })), [KEEP_KEY, old]);
  await context.clearCookies();

  // A public song's player brings the access back without reloading the page.
  const restored = page.waitForResponse("**/auth/restore");
  await page.goto("/c/public/esittely");
  await restored;
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL(/\/c\/public\/esittely$/);
  expect((await fetchIn(page, "/api/songs?choir=jm")).status).toBe(200);
  const now = (JSON.parse((await stored(page)) ?? "{}") as Record<string, string>).jm;
  expect(now).toBeTruthy();
  expect(now).not.toBe(old);
});

test("an /api/me answer that arrives after another tab signed out saves nothing", async ({ page, context }) => {
  await joinJm(page);
  // The Worker answers with the copies while the cookie still holds them; the answer is held back.
  const { answer, release } = await holdAnswer(page, "**/api/me");
  await page.goto("/c/jm");
  // The Worker answered while the cookie still held the link: the copy from before the sign-out.
  expect((await answer).keep?.jm).toBeTruthy();

  const other = await context.newPage();
  await other.goto("/c/jm");
  await expect(other.getByRole("heading", { name: "Joensuun Mieslaulajat" })).toBeVisible();
  await signOut(other);
  await expect.poll(() => stored(other)).toBeNull();

  const answered = page.waitForResponse("**/api/me");
  release();
  await answered;
  // Refused, the list page goes on to sign-in; read the shared storage from the other tab.
  await page.waitForLoadState("networkidle");
  expect(await stored(other)).toBeNull();
  expect((await fetchIn(other, "/api/songs?choir=jm")).status).toBe(401);
});

test("the song list's cache holds no copy of the link", async ({ page }) => {
  await joinJm(page);
  await page.waitForLoadState("networkidle");
  const cached = await page.evaluate(() =>
    Object.keys(sessionStorage).filter((key) => key.startsWith("stemmanauhat:list:")).map((key) => sessionStorage.getItem(key)!));
  expect(cached.length).toBeGreaterThan(0);
  for (const value of cached) expect(JSON.parse(value).me.keep).toBeUndefined();
});

test("a refusal still on its way leaves a newer copy another tab saved", async ({ page, context }) => {
  await page.goto("/signin");
  // Its own look at the stored copies is over before the test plants one, or it races the next page.
  await page.waitForLoadState("networkidle");
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ jm: "eyJrZWVwIjoibGluayJ9.forged" })), KEEP_KEY);
  const { answer, release } = await holdAnswer(page, "**/auth/restore");
  await page.goto("/");
  // The Worker refused the forged copy before the other tab opened the link.
  expect(await answer).toEqual({ restored: [], refused: [0] });

  // Meanwhile another tab opens the choir's current link, which saves its own copy.
  const other = await context.newPage();
  await joinJm(other);
  await expect.poll(async () => JSON.parse((await stored(other)) ?? "{}").jm).not.toBe("eyJrZWVwIjoibGluayJ9.forged");
  const newer = JSON.parse((await stored(other))!).jm as string;

  const answered = page.waitForResponse("**/auth/restore");
  release();
  await answered;
  await page.waitForLoadState("networkidle");
  expect(JSON.parse((await stored(page)) ?? "{}").jm).toBe(newer);
});

test("a copy from before a sign-out lets nobody in, even if no page tidied up after it", async ({ page }) => {
  await joinJm(page);
  const before = (await stored(page))!;
  // The sign-out's answer reached the browser, but the tab closed before its landing page ran.
  expect((await page.request.post("/auth/logout", { maxRedirects: 0 })).status()).toBe(302);
  await page.evaluate(([key, value]) => {
    localStorage.setItem(key!, value!);
    localStorage.setItem("stemmanauhat:out-seen", String(Number.MAX_SAFE_INTEGER)); // nothing tidies up
  }, [KEEP_KEY, before]);
  const refused = page.waitForResponse("**/auth/restore");
  await page.goto("/");
  expect(await (await refused).json()).toEqual({ restored: [], refused: [0] });
  await expect(page.getByRole("link", { name: "Kirjaudu Google-tilillä" })).toBeVisible();
  expect((await fetchIn(page, "/api/songs?choir=jm")).status).toBe(401);
});

test("a newer kept copy brings the choir back even when the cookie holds an old link", async ({ page, context }) => {
  await page.goto("/signin");
  // Its own look at the stored copies is over before the test plants one, or it races the next page.
  await page.waitForLoadState("networkidle");
  // The cookie holds a link generation that no longer counts; the device keeps the current one.
  const stale = (await sessionCookie(SECRET, { links: { jm: 0 }, since: 0 }, Math.floor(Date.now() / 1000))).split(";")[0]!;
  const [name, value] = [stale.slice(0, stale.indexOf("=")), stale.slice(stale.indexOf("=") + 1)];
  await context.addCookies([{ name, value, url: page.url() }]);
  const current = await linkKeep(SECRET, "jm", 1, 0, Math.floor(Date.now() / 1000) + 3600);
  await page.evaluate(([key, token]) => localStorage.setItem(key!, JSON.stringify({ jm: token })), [KEEP_KEY, current]);
  await page.goto("/");
  await expect(page).toHaveURL(/\/c\/jm$/);
  expect((await fetchIn(page, "/api/songs?choir=jm")).status).toBe(200);
});

// The song, asked before loadMe brought this choir's link back from the device (#153), was refused (#187):
// the player asks again once the link is back, and the song opens.
test("a song refused before the kept link came back is asked again and opens", async ({ page, context }) => {
  await page.goto("/signin");
  await page.waitForLoadState("networkidle");
  // The cookie holds a link generation that no longer counts; the device keeps the current one.
  const stale = (await sessionCookie(SECRET, { links: { jm: 0 }, since: 0 }, Math.floor(Date.now() / 1000))).split(";")[0]!;
  const [name, value] = [stale.slice(0, stale.indexOf("=")), stale.slice(stale.indexOf("=") + 1)];
  await context.addCookies([{ name, value, url: page.url() }]);
  const current = await linkKeep(SECRET, "jm", 1, 0, Math.floor(Date.now() / 1000) + 3600);
  await page.evaluate(([key, token]) => localStorage.setItem(key!, JSON.stringify({ jm: token })), [KEEP_KEY, current]);
  const statuses: number[] = [];
  page.on("response", (r) => { if (r.url().endsWith("/api/songs/jm/kokeilu")) statuses.push(r.status()); });
  await page.goto("/c/jm/kokeilu");
  await choosePartIfAsked(page, "Tenori");
  await expect(page.locator(".info-title")).toHaveText("Kokeilulaulu");
  expect(statuses).toEqual([403, 200]);
});

test("a late /api/me answer never replaces a newer copy another tab saved", async ({ page, context }) => {
  await joinJm(page);
  const { answer, release } = await holdAnswer(page, "**/api/me");
  await page.goto("/c/jm");
  // The Worker answered with a copy of the same link that runs out sooner than the one saved below.
  const late = (await answer).keep?.jm as string;
  expect(generationOf(late)).toBe(1);
  // Meanwhile another tab saves a newer copy of the same link (one that runs for longer).
  const newer = await linkKeep(SECRET, "jm", 1, 0, Math.floor(Date.now() / 1000) + 400 * 86400);
  expect(generationOf(newer)).toBe(generationOf(late));
  const other = await context.newPage();
  await other.goto("/signin?error=failed");
  await other.evaluate(([key, token]) => localStorage.setItem(key!, JSON.stringify({ jm: token })), [KEEP_KEY, newer]);
  await other.close();

  const answered = page.waitForResponse("**/api/me");
  release();
  await answered;
  await page.waitForLoadState("networkidle");
  expect(JSON.parse((await stored(page))!).jm).toBe(newer);
  // And it still brings the choir back once the cookie is lost.
  await page.unroute("**/api/me");
  await context.clearCookies();
  await page.goto("/");
  await expect(page).toHaveURL(/\/c\/jm$/);
});

/** The link generation of the copy stored for `choir`. */
async function storedGeneration(page: Page, choir: string): Promise<number> {
  return generationOf((JSON.parse((await stored(page)) ?? "{}") as Record<string, string>)[choir]!);
}

/** Calls the admin page's link action as the seeded admin, in a browser of its own. */
async function adminLink(browser: Browser, body: object): Promise<{ url?: string }> {
  const admin = await browser.newContext();
  const page = await admin.newPage();
  await signInAs(page, "/admin", "yllapito@example.com");
  await expect(page.locator('[data-choir="jm"]')).toBeVisible();
  const answer = await page.evaluate(async (b) => (await fetch("/api/admin/link", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b),
  })).json(), body) as { url?: string };
  await admin.close();
  return answer;
}

// Last in this file: it moves jm's link on, and puts the seeded passphrase back (a later generation).
test("a late /api/me answer never replaces a new link's copy another tab saved", async ({ page, context, browser }) => {
  await joinJm(page);
  const first = await storedGeneration(page, "jm");
  const { answer, release } = await holdAnswer(page, "**/api/me");
  await page.goto("/c/jm");
  // The Worker answered with the old link's copy before the link moved on.
  expect(generationOf((await answer).keep?.jm as string)).toBe(first);
  try {
    // Meanwhile the choir gets a new link, and another tab opens it: that copy is the next generation.
    const { url } = await adminLink(browser, { choir: "jm", renew: true });
    const other = await context.newPage();
    await other.goto(new URL(url!).pathname + new URL(url!).search);
    await expect(other.getByRole("heading", { name: "Joensuun Mieslaulajat" })).toBeVisible();
    await expect.poll(() => storedGeneration(other, "jm")).toBe(first + 1);
    const newer = JSON.parse((await stored(other))!).jm as string;
    await other.close();

    // The held answer carries the old generation's copy: it does not replace the new one.
    const answered = page.waitForResponse("**/api/me");
    release();
    await answered;
    await page.waitForLoadState("networkidle");
    expect(JSON.parse((await stored(page))!).jm).toBe(newer);
    // And the new copy brings the choir back once the cookie is lost.
    await page.unroute("**/api/me");
    await context.clearCookies();
    await page.goto("/");
    await expect(page).toHaveURL(/\/c\/jm$/);
    expect((await fetchIn(page, "/api/songs?choir=jm")).status).toBe(200);
  } finally {
    release();
    await adminLink(browser, { choir: "jm", passphrase: PASSPHRASE });
  }
});
