import { expect, test } from "@playwright/test";
import { fetchIn, PASSPHRASE } from "./helpers";

// Link access is kept in the device's own storage as well as in the cookie (#153):
// a browser that loses the cookie still gets back into the choir without the link.

const KEEP_KEY = "stemmanauhat:link-keep";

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
  // submit() skips the app's own submit handler, as a tab still running an older app
  // would: the Worker's landing page forgets the copy all the same.
  await page.evaluate(`(() => {
    const form = document.createElement("form");
    form.method = "post";
    form.action = "/auth/logout";
    document.body.appendChild(form);
    form.submit();
  })()`);
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
  expect(await page.evaluate((key) => localStorage.getItem(key), KEEP_KEY)).toBeNull();
  expect((await fetchIn(page, "/api/songs?choir=jm")).status).toBe(401);
});

test("a kept copy the Worker refuses is forgotten and lets nobody in", async ({ page }) => {
  await page.goto("/signin");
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
