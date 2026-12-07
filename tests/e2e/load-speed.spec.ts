import { expect, test } from "@playwright/test";
import { choosePartIfAsked, signInAs } from "./helpers";

// The page asks for its song at once, not after `/api/me` has answered (#187): the two used to
// wait on each other, and each took up to three seconds on the live site.
test("the player asks for the song without waiting for /api/me", async ({ page }) => {
  await signInAs(page, "/c/jm", "laulaja@example.com");
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/me", async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  const songAsked = page.waitForRequest("**/api/songs/jm/kokeilu");
  await page.goto("/c/jm/kokeilu");
  await songAsked; // while /api/me is still held
  release();
  await choosePartIfAsked(page, "Tenori");
  await expect(page.locator(".info-title")).toHaveText("Kokeilulaulu");
});

// One query reads every choir for `/api/me` now: the answer still lists only the visitor's own.
test("/api/me lists a member's own choir and the open one, nothing else", async ({ page }) => {
  await signInAs(page, "/c/jm", "laulaja@example.com");
  const me = await page.evaluate(async () => (await fetch("/api/me")).json() as Promise<{
    choirs: { id: string; public: boolean }[]; admin: boolean; joinable: string[];
  }>);
  expect(me.admin).toBe(false);
  expect(me.joinable).toEqual([]);
  expect(me.choirs.map((c) => c.id)).toContain("jm");
  expect(me.choirs.filter((c) => !c.public).map((c) => c.id)).toEqual(["jm"]);
});
