import { expect, test, type Page } from "@playwright/test";
import { choosePartIfAsked, fetchIn, gains, PASSPHRASE, pickSetlist, shownScore, signInAs } from "./helpers";

// Concert recordings as another sound (eerovil/eeron-omat-taskit#344). The seed gives jm's
// Kokeilulaulu one recording lined up with the version live now (a 1 s lead-in, the four bars
// sung twice at 2.5 s a bar), one lined up with an older version, and the
// open list one of its own, of the song it shares with jm (#204).
const REC = "/recordings/jm/kokeilu/kevatkonsertti-2026/c0ffee12";
const MEMORY = "stemmanauhat:song:jm/kokeilu";

async function openKokeilu(page: Page) {
  await page.goto(`/?user=jm&passphrase=${PASSPHRASE}`);
  await page.goto("/c/jm/kokeilu");
  await choosePartIfAsked(page, "Tenori");
  await expect(gains(page)).toHaveAttribute("data-player", /midi|file|sung|concert/);
  const hint = page.getByRole("button", { name: "Selvä" });
  if (await hint.count()) await hint.click();
}

/** Moves the music to `seconds` with the position slider. */
async function seekTo(page: Page, seconds: number) {
  await page.getByRole("slider", { name: "Kohta" }).fill(String(seconds));
}

test("recording files: only the choir's own, for the version live now, and only its two files", async ({ page }) => {
  await page.goto("/signin");
  expect((await fetchIn(page, `${REC}/timing.json`)).status).toBe(401);

  await page.goto(`/?user=jm&passphrase=${PASSPHRASE}`);
  expect((await fetchIn(page, `${REC}/timing.json`)).status).toBe(200);
  const audio = await fetchIn(page, `${REC}/audio.mp3`, { Range: "bytes=0-9" });
  expect(audio.status).toBe(206);
  expect(audio.type).toBe("audio/mpeg");
  // Another content hash, another file name, a line-up of an older version: none served.
  expect((await fetchIn(page, "/recordings/jm/kokeilu/kevatkonsertti-2026/deadbeef/timing.json")).status).toBe(404);
  expect((await fetchIn(page, `${REC}/score.musicxml`)).status).toBe(404);
  expect((await fetchIn(page, "/recordings/jm/kokeilu/vanha-konsertti/c0ffee12/timing.json")).status).toBe(404);
  // Another choir's link does not open jm's.
  expect((await fetchIn(page, "/recordings/naiskuoro/kokeilu/kevatkonsertti-2026/c0ffee12/timing.json")).status).toBe(403);

  const song = await page.evaluate(async () => (await (await fetch("/api/songs/jm/kokeilu")).json()) as { recordings: unknown });
  // Newest first; the line-up of an older version is left out.
  expect(song.recordings).toEqual([{
    id: "kevatkonsertti-2026", name: "Kevätkonsertti 2026", recordedOn: "2026-05-16", duration: 22,
    base: `${"/recordings/jm/kokeilu/kevatkonsertti-2026/c0ffee12"}/`,
  }, {
    id: "syyskonsertti-2025", name: "Syyskonsertti 2025", recordedOn: "2025-11-22", duration: 22,
    base: "/recordings/jm/kokeilu/syyskonsertti-2025/c0ffee12/",
  }]);
});

test("the open list gives, signed out, only the recording published there, never a private choir's", async ({ page }) => {
  await page.goto("/c/public");
  const recordings = (path: string) => page.evaluate(async (p) =>
    ((await (await fetch(`/api/songs/${p}`)).json()) as { recordings?: unknown }).recordings, path);
  // The song is jm's too, with the same files; jm has three recordings of it and the open list one.
  expect(await recordings("public/kokeilu")).toEqual([{
    id: "kevatkonsertti-2026", name: "Esimerkkikuoro, kevätkonsertti 2026", recordedOn: "2026-05-16", duration: 22,
    base: "/recordings/public/kokeilu/kevatkonsertti-2026/c0ffee12/",
  }]);
  const status = async (path: string) => (await fetchIn(page, `/recordings/${path}`)).status;
  expect(await status("public/kokeilu/kevatkonsertti-2026/c0ffee12/timing.json")).toBe(200);
  expect(await status("public/kokeilu/kevatkonsertti-2026/c0ffee12/audio.mp3")).toBe(200);
  // jm's other recordings of the shared song: not through the open list, nor from jm's own address.
  for (const id of ["syyskonsertti-2025", "vanha-konsertti"]) {
    expect(await status(`public/kokeilu/${id}/c0ffee12/audio.mp3`)).toBe(404);
  }
  for (const id of ["kevatkonsertti-2026", "syyskonsertti-2025"]) {
    expect(await status(`jm/kokeilu/${id}/c0ffee12/audio.mp3`)).toBe(401);
  }
  expect(await recordings("jm/kokeilu")).toBeUndefined();
  // A row of the open list's that points at jm's folder is neither listed nor served.
  expect(await recordings("public/esittely")).toEqual([]);
  expect(await status("public/esittely/kevatkonsertti-2026/c0ffee12/audio.mp3")).toBe(404);
});

test("signed out, the open list's recording plays and the score follows it", async ({ page }) => {
  await page.goto("/c/public/kokeilu");
  await choosePartIfAsked(page, "Tenori");
  await page.getByRole("button", { name: "Selvä" }).click();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  if (process.env.SCREENSHOTS_DIR) await page.screenshot({ path: `${process.env.SCREENSHOTS_DIR}/open-list-concert-sound.png` });
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByRole("button", { name: "Tauko" })).toHaveAttribute("data-sounding", "1", { timeout: 10_000 });
  // Bar 2 starts at 3.5 s of the recording.
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", "1", { timeout: 10_000 });
});

/** A JSON POST from inside the page, with its cookies. */
async function postIn(page: Page, url: string, body: unknown) {
  return page.evaluate(async ([u, b]) => {
    const r = await fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
    return { status: r.status, body: (await r.json()) as { id?: number } };
  }, [url, body] as const);
}

test("the song list marks the songs with a concert recording for the version live now, and only those", async ({ page, browser }) => {
  const row = (title: string) => page.locator(".songs li", { has: page.getByRole("link", { name: title }) });
  await page.goto(`/?user=jm&passphrase=${PASSPHRASE}`);
  await expect(row("Kokeilulaulu").getByRole("img", { name: "Konserttitallenne" })).toBeVisible();
  // Iltalaulu's only recording was lined up with an older version.
  await expect(row("Iltalaulu")).toBeVisible();
  await expect(row("Iltalaulu").locator(".concert-mark")).toHaveCount(0);
  await expect(page.locator(".concert-mark")).toHaveCount(1);
  // The sung-version mark is gone (Eero, 2026-12-06).
  await expect(page.getByRole("img", { name: "Laulettu versio" })).toHaveCount(0);

  // In a setlist, and in a search that finds songs outside the picked one, the mark stays.
  const admin = await (await browser.newContext()).newPage();
  await signInAs(admin, "/c/jm", "yllapito@example.com");
  const ids: number[] = [];
  for (const [name, songs] of [["Merkit A", ["iltalaulu", "kokeilu"]], ["Merkit B", ["iltalaulu"]]] as const) {
    const made = await postIn(admin, "/api/admin/setlists", { choir: "jm", name, songs });
    expect(made.status).toBe(200);
    ids.push(made.body.id!);
  }
  try {
    await page.reload();
    await pickSetlist(page, "Merkit A");
    await expect(page.locator(".songs .place")).toHaveText(["1.", "2."]);
    await expect(row("Kokeilulaulu").getByRole("img", { name: "Konserttitallenne" })).toBeVisible();
    await expect(page.locator(".concert-mark")).toHaveCount(1);
    await pickSetlist(page, "Merkit B");
    await page.getByLabel("Hae kappaletta").fill("koke");
    const other = page.locator(".songs.others li", { has: page.getByRole("link", { name: "Kokeilulaulu" }) });
    await expect(other.getByRole("img", { name: "Konserttitallenne" })).toBeVisible();
  } finally {
    // The setlists test starts from a choir with none.
    for (const id of ids) await postIn(admin, "/api/admin/setlists", { choir: "jm", id, delete: true });
  }

  // The open list marks only the song with a recording published there.
  await page.goto("/c/public");
  await expect(row("Esittelylaulu")).toBeVisible();
  await expect(row("Yhteinen laulu").getByRole("img", { name: "Konserttitallenne" })).toBeVisible();
  await expect(page.locator(".concert-mark")).toHaveCount(1);
  if (process.env.SCREENSHOTS_DIR) await page.screenshot({ path: `${process.env.SCREENSHOTS_DIR}/open-list-mark.png` });
  await expect(page.getByRole("img", { name: "Laulettu versio" })).toHaveCount(0);
  // So does the home page's open list, signed out; no sung mark on Laulettu laulu.
  const home = await (await browser.newContext()).newPage();
  await home.goto("/");
  await expect(home.getByRole("link", { name: "Laulettu laulu" })).toBeVisible();
  await expect(home.locator(".concert-mark")).toHaveCount(1);
  if (process.env.SCREENSHOTS_DIR) await home.screenshot({ path: `${process.env.SCREENSHOTS_DIR}/open-list-home.png` });
  await expect(home.getByRole("img", { name: "Laulettu versio" })).toHaveCount(0);
});

test("Ääni's recording plays at the same note, hides tempo and mix, and Piano goes back there", async ({ page }) => {
  await openKokeilu(page);
  await page.getByRole("button", { name: "Säädöt" }).click();
  const sound = page.getByRole("group", { name: "Ääni" });
  await expect(sound.getByRole("button", { name: "Piano" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "Tempo" })).toBeVisible();
  // Piano 5 s is bar 3, beat 2; the recording plays it at 1 + 2 × 2.5 + 2 × 0.625 = 7.25 s.
  await seekTo(page, 5);
  await expect(page.getByTestId("time")).toHaveText("0:05");
  await sound.getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await expect(sound.getByRole("button", { name: "Konsertti" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("concert-pick")).toHaveValue("rec:kevatkonsertti-2026");
  await expect(page.getByTestId("time")).toHaveText("0:07");
  await expect(page.locator(".dock")).toContainText("/ 0:22");
  await expect(page.getByRole("group", { name: "Tempo" })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Miten kuuntelet" })).toHaveCount(0);
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", "2");
  // The second verse's bar 1 is the piano's bar 1: 12 s is beat 1.6 there, 0.8 s on the piano.
  await seekTo(page, 12);
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", "0");
  await sound.getByRole("button", { name: "Piano" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", /midi|file/);
  await expect(page.getByTestId("cursor")).toHaveAttribute("data-measure", "0");
  await expect(page.getByTestId("time")).toHaveText("0:00");
  await expect(page.getByRole("group", { name: "Tempo" })).toBeVisible();
});

test("the recording plays by itself, whatever the part", async ({ page }) => {
  await openKokeilu(page);
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await expect(page.getByText("Konserttitallenne soi omassa tempossaan.")).toBeVisible();
  await expect(page.getByTestId("concert-piano")).toHaveCount(0);
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await expect(shownScore(page)).toBeVisible();
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByTestId("time")).not.toHaveText("0:00", { timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Tauko" })).toHaveAttribute("data-sounding", "1");
});

test("a remembered recording opens again, and a loop that cannot fit the piano is cleared with a notice", async ({ page }) => {
  // The loop last used on the recording: verse 1's bar 4 to verse 2's bar 1. On the piano, which
  // plays the verse once, it would end before it starts.
  await page.addInitScript(([key]) => {
    if (!localStorage.getItem(key!)) {
      localStorage.setItem(key!, JSON.stringify({
        part: "Tenori", concert: "kevatkonsertti-2026", loops: { "kevatkonsertti-2026/c0ffee12": { from: 3, to: 4 } },
      }));
    }
  }, [MEMORY]);
  await openKokeilu(page);
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  await expect(page.getByTestId("loop-from")).toHaveText("Tahti 4 (1.)");
  await expect(page.getByTestId("loop-to")).toHaveText("Tahti 1 (2.)");
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Piano" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", /midi|file/);
  await expect(page.getByTestId("loop-cleared")).toBeVisible();
  await expect(page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Pois" }))
    .toHaveAttribute("aria-pressed", "true");
  // The piano is now the remembered sound.
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).concert, MEMORY)).toBeUndefined();
  // A later switch that fits takes the notice away.
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await expect(page.getByTestId("loop-cleared")).toHaveCount(0);
});

test("a loop that is not playing stays with its own sound when the sound changes", async ({ page }) => {
  await page.addInitScript(([key]) => {
    if (!localStorage.getItem(key!)) {
      localStorage.setItem(key!, JSON.stringify({
        part: "Tenori", concert: "kevatkonsertti-2026", loops: { "kevatkonsertti-2026/c0ffee12": { from: 3, to: 4 } },
      }));
    }
  }, [MEMORY]);
  await openKokeilu(page);
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Piano" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", /midi|file/);
  await expect(page.getByTestId("loop-cleared")).toHaveCount(0);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).loops, MEMORY))
    .toEqual({ "kevatkonsertti-2026/c0ffee12": { from: 3, to: 4 } });
});

test("a loop kept for an older cut of the recording is not used on the new one", async ({ page }) => {
  await page.addInitScript(([key]) => {
    if (!localStorage.getItem(key!)) {
      localStorage.setItem(key!, JSON.stringify({
        part: "Tenori", concert: "kevatkonsertti-2026", loops: { "kevatkonsertti-2026/0ldc0t00": { from: 3, to: 4 } },
      }));
    }
  }, [MEMORY]);
  await openKokeilu(page);
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Kertaus" }).getByRole("button", { name: "Päällä" }).click();
  await expect(page.getByTestId("loop-from")).not.toHaveText("Tahti 4 (1.)");
});

test("a recording that fails to load leaves the choice on what still plays", async ({ page }) => {
  await page.route("**/recordings/jm/kokeilu/syyskonsertti-2025/**", (route) => route.fulfill({ status: 404, body: "" }));
  await openKokeilu(page);
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  const pick = page.getByTestId("concert-pick");
  await pick.selectOption({ label: "Syyskonsertti 2025" });
  await expect(page.getByText("Tallennetta ei saatu soimaan.")).toBeVisible();
  await expect(pick).toHaveValue("rec:kevatkonsertti-2026");
  await expect(page.getByTestId("concert-name")).toHaveText("Kevätkonsertti 2026");
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).concert, MEMORY)).toBe("kevatkonsertti-2026");
});

test("when the phone pauses the recording by itself, the place stays where it stopped", async ({ page }) => {
  // Keep each <audio> the page makes, to pause it as the phone would.
  await page.addInitScript(() => {
    const made: HTMLAudioElement[] = [];
    (window as unknown as { made: HTMLAudioElement[] }).made = made;
    const Real = window.Audio;
    window.Audio = function (src?: string) { const a = new Real(src); made.push(a); return a; } as unknown as typeof Audio;
  });
  await openKokeilu(page);
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await seekTo(page, 5);
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByTestId("time")).toHaveText("0:07", { timeout: 10_000 });
  const stopped = await page.evaluate(() => {
    const a = (window as unknown as { made: HTMLAudioElement[] }).made.find((x) => !x.paused)!;
    a.pause();
    return a.currentTime;
  });
  expect(stopped).toBeGreaterThan(6.5);
  await expect(page.getByTestId("time")).toHaveText("0:07");
  // The page shows it paused, and one tap on Soita goes on from there.
  await page.getByRole("button", { name: "Soita" }).click();
  await expect(page.getByTestId("time")).toHaveText("0:08", { timeout: 10_000 });
});

test("a piano that fails to load leaves the recording playing and chosen", async ({ page }) => {
  await openKokeilu(page);
  await page.getByRole("button", { name: "Säädöt" }).click();
  const sound = page.getByRole("group", { name: "Ääni" });
  await sound.getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await page.route("**/score.mid", (route) => route.fulfill({ status: 404, body: "" }));
  await sound.getByRole("button", { name: "Piano" }).click();
  await expect(page.getByTestId("switch-failed")).toHaveText("Pianoa ei saatu soimaan.");
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await expect(sound.getByRole("button", { name: "Konsertti" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("concert-pick")).toHaveValue("rec:kevatkonsertti-2026");
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).concert, MEMORY)).toBe("kevatkonsertti-2026");
  // Once the piano loads again, it comes in.
  await page.unroute("**/score.mid");
  await sound.getByRole("button", { name: "Piano" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", /midi|file/);
  await expect(page.getByTestId("switch-failed")).toHaveCount(0);
});

test("a piano load overtaken by a recording changes nothing when it lands late", async ({ page }) => {
  // Keep each <audio> the page makes (recordings are told apart from the lock screen's by their
  // address), and count the audio contexts closed: the late piano's
  // own context closes when it is dropped.
  await page.addInitScript(() => {
    const w = window as unknown as { made: HTMLAudioElement[]; contextsClosed: number };
    w.made = [];
    w.contextsClosed = 0;
    const Real = window.Audio;
    window.Audio = function (src?: string) { const a = new Real(src); w.made.push(a); return a; } as unknown as typeof Audio;
    const close = AudioContext.prototype.close;
    AudioContext.prototype.close = function () { w.contextsClosed++; return close.call(this); };
  });
  const sounding = () => page.evaluate(() => (window as unknown as { made: HTMLAudioElement[] }).made
    .flatMap((a, i) => (!a.paused && a.src.includes("/recordings/") ? [{ i, src: new URL(a.src).pathname, t: a.currentTime }] : [])));
  await openKokeilu(page);
  await page.getByRole("button", { name: "Säädöt" }).click();
  const sound = page.getByRole("group", { name: "Ääni" });
  await sound.getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await page.getByRole("button", { name: "Sulje säädöt" }).click();
  await page.getByRole("button", { name: "Soita" }).click();
  await expect.poll(async () => (await sounding()).map((a) => a.src)).toEqual([`${REC}/audio.mp3`]);
  const first = (await sounding())[0]!.i;
  // The piano's file is held back while the recording is picked again and a new player of it plays.
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let asked!: () => void;
  const requested = new Promise<void>((r) => { asked = r; });
  await page.route("**/score.mid", async (route) => { asked(); await held; await route.continue(); });
  await page.getByRole("button", { name: "Säädöt" }).click();
  await sound.getByRole("button", { name: "Piano" }).click();
  await requested;
  await sound.getByRole("button", { name: "Konsertti" }).click();
  await expect.poll(async () => (await sounding()).map((a) => [a.i > first, a.src])).toEqual([[true, `${REC}/audio.mp3`]]);
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  const replacement = (await sounding())[0]!.i;
  const before = (await sounding())[0]!.t;
  await expect.poll(async () => (await sounding())[0]?.t ?? 0).toBeGreaterThan(before);
  // Let the piano land, and wait until it has been made and dropped (its context closed).
  const closed = await page.evaluate(() => (window as unknown as { contextsClosed: number }).contextsClosed);
  release();
  await expect.poll(() => page.evaluate(() => (window as unknown as { contextsClosed: number }).contextsClosed), { timeout: 15_000 }).toBeGreaterThan(closed);
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await expect(page.getByTestId("concert-name")).toHaveText("Kevätkonsertti 2026");
  await expect(sound.getByRole("button", { name: "Konsertti" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("concert-pick")).toHaveValue("rec:kevatkonsertti-2026");
  await expect(page.locator(".dock")).toContainText("/ 0:22");
  await expect(page.getByRole("group", { name: "Tempo" })).toHaveCount(0);
  expect((await sounding()).map((a) => a.i)).toEqual([replacement]);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).concert, MEMORY)).toBe("kevatkonsertti-2026");
  // Piano still answers.
  await page.unroute("**/score.mid");
  await sound.getByRole("button", { name: "Piano" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", /midi|file/);
  await expect(page.getByRole("group", { name: "Tempo" })).toBeVisible();
});

test("singing that fails to load leaves the recording playing and chosen", async ({ page }) => {
  // Kokeilulaulu as if sung, with part files that are not there.
  await page.route("**/api/songs/jm/kokeilu", async (route) => {
    const response = await route.fetch();
    const song = await response.json();
    song.parts = song.parts.map((p: { name: string }, i: number) => ({ ...p, file: `parts/missing-${i}.mp3`, sung: true }));
    await route.fulfill({ response, json: song });
  });
  await openKokeilu(page);
  await page.getByRole("button", { name: "Säädöt" }).click();
  const sound = page.getByRole("group", { name: "Ääni" });
  await sound.getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await sound.getByRole("button", { name: "Laulu" }).click();
  await expect(page.getByTestId("switch-failed")).toHaveText("Laulua ei saatu soimaan, tallenne soi edelleen.");
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await expect(sound.getByRole("button", { name: "Konsertti" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("concert-pick")).toBeVisible();
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).concert, MEMORY)).toBe("kevatkonsertti-2026");
});

test.describe("Firefox on Android (the score slides as picture pieces)", () => {
  test.use({ userAgent: "Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0" });
  test("the sliding score takes the recording's timing, and the piano's again on the way back", async ({ page }) => {
    await openKokeilu(page);
    // How long the line's slide runs: the timing's length.
    const slide = () => page.locator(".score-pieces .piece").first()
      .evaluate((el) => Number(el.getAnimations()[0]?.effect?.getTiming().duration ?? 0));
    await expect(page.locator(".score-pieces .piece").first()).toBeVisible();
    await expect.poll(slide).toBeGreaterThan(0);
    const piano = await slide();
    await page.getByRole("button", { name: "Säädöt" }).click();
    const sound = page.getByRole("group", { name: "Ääni" });
    await sound.getByRole("button", { name: "Konsertti" }).click();
    await expect(gains(page)).toHaveAttribute("data-player", "concert");
    await expect.poll(slide).toBeGreaterThan(piano + 5000);
    await sound.getByRole("button", { name: "Piano" }).click();
    await expect(gains(page)).toHaveAttribute("data-player", "file");
    await expect.poll(slide).toBeCloseTo(piano, -2);
  });
});

test("Konsertti plays the newest recording; the list picks another, and Konsertti comes back to it", async ({ page }) => {
  await openKokeilu(page);
  await page.getByRole("button", { name: "Säädöt" }).click();
  const sound = page.getByRole("group", { name: "Ääni" });
  await sound.getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  const pick = page.getByTestId("concert-pick");
  await expect(pick.locator("option")).toHaveText(["Kevätkonsertti 2026", "Syyskonsertti 2025"]);
  await pick.selectOption({ label: "Syyskonsertti 2025" });
  await expect(page.getByTestId("concert-name")).toHaveText("Syyskonsertti 2025");
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).concert, MEMORY)).toBe("syyskonsertti-2025");
  await sound.getByRole("button", { name: "Piano" }).click();
  await expect(pick).toHaveCount(0);
  await expect(gains(page)).toHaveAttribute("data-player", /midi|file/);
  await sound.getByRole("button", { name: "Konsertti" }).click();
  await expect(pick).toHaveValue("rec:syyskonsertti-2025");
});

test("Konsertti follows the singer to the next song: the same concert, else the newest; Piano ends it", async ({ page }) => {
  const SETTINGS = "stemmanauhat:settings";
  /** Forgets what Kokeilulaulu itself remembers, except the part, so only the carried choice counts. */
  const forgetSong = () => page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ part: "Tenori" })), MEMORY);
  const carried = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}").concert, SETTINGS);
  await openKokeilu(page);
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Konsertti" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await page.getByTestId("concert-pick").selectOption({ label: "Syyskonsertti 2025" });
  await expect(page.getByTestId("concert-name")).toHaveText("Syyskonsertti 2025");
  expect(await carried()).toBe("syyskonsertti-2025");

  // A song without a recording for its version now plays the piano, and the choice stays carried.
  await page.goto("/c/jm/iltalaulu");
  await choosePartIfAsked(page, "Tenori");
  await expect(gains(page)).toHaveAttribute("data-player", /midi|file/);
  expect(await carried()).toBe("syyskonsertti-2025");

  // The next song with a recording opens on the same concert, without a memory of its own.
  await forgetSong();
  await openKokeilu(page);
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await page.getByRole("button", { name: "Säädöt" }).click();
  await expect(page.getByTestId("concert-pick")).toHaveValue("rec:syyskonsertti-2025");

  // A concert this song was not recorded at: the newest of its own.
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ concert: "joulukonsertti-2025" })), SETTINGS);
  await forgetSong();
  await openKokeilu(page);
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await page.getByRole("button", { name: "Säädöt" }).click();
  await expect(page.getByTestId("concert-pick")).toHaveValue("rec:kevatkonsertti-2026");

  // Piano ends it for every song, also one that remembers a recording of its own.
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Piano" }).click();
  await expect(gains(page)).toHaveAttribute("data-player", /midi|file/);
  expect(await carried()).toBeNull();
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ part: "Tenori", concert: "kevatkonsertti-2026" })), MEMORY);
  await openKokeilu(page);
  await expect(gains(page)).toHaveAttribute("data-player", /midi|file/);
});

test("a carried recording that fails as the song opens leaves the piano playing and the choice carried", async ({ page }) => {
  await page.route("**/recordings/jm/kokeilu/kevatkonsertti-2026/**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.addInitScript(() => {
    if (!localStorage.getItem("stemmanauhat:settings")) {
      localStorage.setItem("stemmanauhat:settings", JSON.stringify({ concert: "kevatkonsertti-2026" }));
    }
  });
  await openKokeilu(page);
  await page.getByRole("button", { name: "Säädöt" }).click();
  await expect(page.getByText("Tallennetta ei saatu soimaan.")).toBeVisible();
  await expect(gains(page)).toHaveAttribute("data-player", /midi|file/);
  await expect(page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Piano" })).toHaveAttribute("aria-pressed", "true");
  // The next song, or this one when the network is back, tries the concert again.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("stemmanauhat:settings")!).concert)).toBe("kevatkonsertti-2026");
  // Piano, already playing, still ends Konsertti for the next song.
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Piano" }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("stemmanauhat:settings")!).concert)).toBeNull();
});

test("a carried concert this song lacks opens the song's own earlier pick, and keeps the carried one", async ({ page }) => {
  await page.addInitScript(([key]) => {
    if (!localStorage.getItem("stemmanauhat:settings")) {
      localStorage.setItem("stemmanauhat:settings", JSON.stringify({ concert: "joulukonsertti-2025" }));
      localStorage.setItem(key!, JSON.stringify({ part: "Tenori", concert: "syyskonsertti-2025" }));
    }
  }, [MEMORY]);
  await openKokeilu(page);
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  await page.getByRole("button", { name: "Säädöt" }).click();
  await expect(page.getByTestId("concert-pick")).toHaveValue("rec:syyskonsertti-2025");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("stemmanauhat:settings")!).concert)).toBe("joulukonsertti-2025");
});

test("tapping Konsertti while a remembered recording already plays makes it the carried concert", async ({ page }) => {
  // Only this song's own memory, as a browser had it before the choice was carried.
  await page.addInitScript(([key]) => {
    if (!localStorage.getItem(key!)) localStorage.setItem(key!, JSON.stringify({ part: "Tenori", concert: "syyskonsertti-2025" }));
  }, [MEMORY]);
  await openKokeilu(page);
  await expect(gains(page)).toHaveAttribute("data-player", "concert");
  const carried = () => page.evaluate(() => JSON.parse(localStorage.getItem("stemmanauhat:settings") ?? "{}").concert);
  expect(await carried()).toBeUndefined();
  await page.getByRole("button", { name: "Säädöt" }).click();
  await page.getByRole("group", { name: "Ääni" }).getByRole("button", { name: "Konsertti" }).click();
  expect(await carried()).toBe("syyskonsertti-2025");
});

test("with Laulu carried, a recording that fails as the song opens sings instead, and Laulu ends Konsertti", async ({ page }) => {
  // Kokeilulaulu as if sung, its parts the two-part fixture's MP3s.
  await page.route("**/api/songs/jm/kokeilu", async (route) => {
    const response = await route.fetch();
    const song = await response.json();
    song.parts = song.parts.map((p: { name: string }, i: number) => ({ ...p, file: `parts/sung-test-${i}.mp3`, sung: true }));
    await route.fulfill({ response, json: song });
  });
  const FILES = ["tests/fixtures/two-part/parts/1-Tenori.mp3", "tests/fixtures/two-part/parts/2-Basso.mp3"];
  await page.route("**/parts/sung-test-*.mp3", (route) =>
    route.fulfill({ path: FILES[Number(/sung-test-(\d+)/.exec(route.request().url())![1]) % 2], contentType: "audio/mpeg" }));
  await page.route("**/recordings/jm/kokeilu/kevatkonsertti-2026/**", (route) => route.fulfill({ status: 404, body: "" }));
  await page.addInitScript(([key]) => {
    if (!localStorage.getItem("stemmanauhat:settings")) {
      localStorage.setItem("stemmanauhat:settings", JSON.stringify({ sound: "sung", concert: "kevatkonsertti-2026" }));
      localStorage.setItem(key!, JSON.stringify({ part: "Tenori", concert: "kevatkonsertti-2026" }));
    }
  }, [MEMORY]);
  await openKokeilu(page);
  await expect(gains(page)).toHaveAttribute("data-player", "sung");
  const settings = () => page.evaluate(() => JSON.parse(localStorage.getItem("stemmanauhat:settings")!));
  expect(await settings()).toMatchObject({ sound: "sung", concert: "kevatkonsertti-2026" });
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).concert, MEMORY)).toBe("kevatkonsertti-2026");
  await page.getByRole("button", { name: "Säädöt" }).click();
  const sound = page.getByRole("group", { name: "Ääni" });
  await expect(sound.getByRole("button", { name: "Laulu" })).toHaveAttribute("aria-pressed", "true");
  await sound.getByRole("button", { name: "Laulu" }).click();
  expect((await settings()).concert).toBeNull();
});
