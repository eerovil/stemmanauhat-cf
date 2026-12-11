import { expect, test, type Page } from "@playwright/test";
import { fetchIn, PASSPHRASE, pickSetlist, setlistButton, signInAs } from "./helpers";

/** A JSON POST from inside the page, with its cookies. */
async function postIn(page: Page, url: string, body: unknown) {
  return page.evaluate(async ([u, b]) => {
    const r = await fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
    return { status: r.status, body: (await r.json()) as { id?: number } };
  }, [url, body] as const);
}

test("an admin makes a setlist, and a singer sees only its songs in its order", async ({ page, browser }) => {
  await signInAs(page, "/c/jm", "yllapito@example.com");
  // No setlists yet: no picker, only the admin's button.
  await expect(page.getByRole("button", { name: "Uusi setlista" })).toBeVisible();
  await expect(setlistButton(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Uusi setlista" }).click();
  await page.getByLabel("Setlistan nimi").fill("Kevätkonsertti");
  const edit = page.locator(".setlist-edit");
  await edit.getByRole("checkbox", { name: "Kokeilulaulu" }).click();
  await edit.getByRole("checkbox", { name: "Iltalaulu" }).click();
  await page.getByRole("button", { name: "Siirrä ylös: Iltalaulu" }).click();
  await expect(edit.locator(".picked li")).toHaveText([/Iltalaulu/, /Kokeilulaulu/]);
  await page.getByRole("button", { name: "Tallenna" }).click();

  await expect(page.getByText("Tallennettu.")).toBeVisible();
  await expect(setlistButton(page)).toHaveText(/^Kevätkonsertti/);
  await expect(page.locator(".songs li .song-title")).toHaveText(["Iltalaulu", "Kokeilulaulu"]);
  await expect(page.locator(".songs .place")).toHaveText(["1.", "2."]);
  await expect(page.getByRole("group", { name: "Järjestys" })).toHaveCount(0);

  // A singer picks it from the panel; it stays picked after a reload.
  const singer = await (await browser.newContext()).newPage();
  await signInAs(singer, "/c/jm", "laulaja@example.com");
  await expect(singer.locator(".songs li .song-title")).toHaveText(["Epätasainen", "Iltalaulu", "Kokeilulaulu"]);
  await pickSetlist(singer, "Kevätkonsertti");
  await expect(singer.locator(".songs li .song-title")).toHaveText(["Iltalaulu", "Kokeilulaulu"]);
  await expect(singer.getByRole("button", { name: "Muokkaa" })).toHaveCount(0);
  await expect(singer.getByRole("button", { name: "Uusi setlista" })).toHaveCount(0);
  await singer.reload();
  await expect(singer.locator(".songs li .song-title")).toHaveText(["Iltalaulu", "Kokeilulaulu"]);
  // Search filters inside the setlist, and each song keeps its place.
  await singer.getByLabel("Hae kappaletta").fill("koke");
  await expect(singer.locator(".songs li .song-title")).toHaveText(["Kokeilulaulu"]);
  await expect(singer.locator(".songs .place")).toHaveText(["2."]);
  // A search also finds the songs outside the setlist, under their own heading (#49).
  await singer.getByLabel("Hae kappaletta").fill("epä");
  await expect(singer.locator(".others-heading")).toHaveText("Muut kappaleet");
  await expect(singer.locator(".songs.others .song-title")).toHaveText(["Epätasainen"]);
  await expect(singer.locator(".songs .place")).toHaveCount(0);
  await singer.getByLabel("Hae kappaletta").fill("");
  await expect(singer.locator(".songs.others")).toHaveCount(0);
  // The picked setlist is marked, and says what it leaves out.
  await expect(setlistButton(singer)).toHaveClass(/picked/);
  await expect(singer.locator(".setlist-note")).toContainText("Setlistassa 2 kappaletta, kaikkiaan 3.");
  await singer.locator(".setlists").getByRole("button", { name: "Näytä kaikki" }).click();
  await expect(singer.locator(".songs li a")).toHaveCount(3);
  await expect(setlistButton(singer)).not.toHaveClass(/picked/);
  await expect(singer.locator(".setlist-note")).toHaveCount(0);
  await singer.reload();
  await expect(setlistButton(singer)).toHaveText(/^Kaikki kappaleet/);
  await expect(singer.locator(".songs li a")).toHaveCount(3);
  // The note's own button does the same.
  await pickSetlist(singer, "Kevätkonsertti");
  await singer.locator(".setlist-note").getByRole("button", { name: "Näytä kaikki" }).click();
  await expect(setlistButton(singer)).toHaveText(/^Kaikki kappaleet/);
  await expect(singer.locator(".songs li a")).toHaveCount(3);

  // The admin removes a song, then deletes the setlist.
  await page.getByRole("button", { name: "Muokkaa" }).click();
  await edit.getByRole("checkbox", { name: "Iltalaulu" }).click();
  await page.getByRole("button", { name: "Tallenna" }).click();
  await expect(page.locator(".songs li .song-title")).toHaveText(["Kokeilulaulu"]);
  await page.getByRole("button", { name: "Muokkaa" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Poista setlista" }).click();
  await expect(page.getByText("Setlista poistettu.")).toBeVisible();
  await expect(setlistButton(page)).toHaveCount(0);
  await expect(page.locator(".songs li a")).toHaveCount(3);
});

test("only an admin may change setlists, and only with songs of that choir", async ({ page, browser }) => {
  await signInAs(page, "/c/jm", "yllapito@example.com");
  const made = await postIn(page, "/api/admin/setlists", { choir: "jm", name: "Testi", songs: ["kokeilu"] });
  expect(made.status).toBe(200);
  const id = made.body.id as number;
  expect((await postIn(page, "/api/admin/setlists", { choir: "jm", name: "X", songs: ["esittely"] })).status).toBe(400);
  expect((await postIn(page, "/api/admin/setlists", { choir: "jm", name: "", songs: [] })).status).toBe(400);
  expect((await postIn(page, "/api/admin/setlists", { choir: "nope", name: "X", songs: [] })).status).toBe(400);
  // A setlist of one choir cannot be changed or deleted through another.
  expect((await postIn(page, "/api/admin/setlists", { choir: "public", id, delete: true })).status).toBe(400);
  expect((await postIn(page, "/api/admin/setlists", { choir: "public", id, name: "X", songs: [] })).status).toBe(400);

  const member = await (await browser.newContext()).newPage();
  await signInAs(member, "/c/jm", "laulaja@example.com");
  expect((await postIn(member, "/api/admin/setlists", { choir: "jm", id, delete: true })).status).toBe(403);

  // A browser that came in by link reads the setlists but cannot change them.
  const linked = await (await browser.newContext()).newPage();
  await linked.goto(`/?user=jm&passphrase=${PASSPHRASE}`);
  const list = await fetchIn(linked, "/api/songs?choir=jm");
  expect(list.status).toBe(200);
  const songs = await linked.evaluate(async () => ((await (await fetch("/api/songs?choir=jm")).json()) as { setlists: unknown }).setlists);
  expect(songs).toEqual([{ id, name: "Testi", songs: ["kokeilu"] }]);
  expect((await postIn(linked, "/api/admin/setlists", { choir: "jm", id, delete: true })).status).toBe(403);

  const signedOut = await (await browser.newContext()).newPage();
  await signedOut.goto("/signin");
  expect((await postIn(signedOut, "/api/admin/setlists", { choir: "jm", id, delete: true })).status).toBe(403);

  expect((await postIn(page, "/api/admin/setlists", { choir: "jm", id, delete: true })).status).toBe(200);
});

test("many setlists are listed by year, searched, and the ones opened last come first (#202)", async ({ page, browser }) => {
  await signInAs(page, "/c/jm", "yllapito@example.com");
  const names = ["Joulukonsertti 2024", "Kevätkonsertti 2026", "Perusohjelmisto", "Joulukonsertti 2026", "Kevätkonsertti 2024",
    "Joulukonsertti 2025", "Kevätkonsertti 2025", "Kesäkiertue 2025"];
  const ids: number[] = [];
  const make = async (name: string) => {
    const made = await postIn(page, "/api/admin/setlists", { choir: "jm", name, songs: ["kokeilu"] });
    expect(made.status).toBe(200);
    ids.push(made.body.id!);
  };
  try {
    for (const name of names) await make(name);
    const singer = await (await browser.newContext()).newPage();
    await signInAs(singer, "/c/jm", "laulaja@example.com");
    const panel = singer.getByRole("dialog", { name: "Setlistat" });
    const headings = panel.getByRole("heading", { level: 3 });
    const rows = panel.locator("li .name");
    const byYear = ["Perusohjelmisto", "Joulukonsertti 2026", "Kevätkonsertti 2026", "Joulukonsertti 2025", "Kesäkiertue 2025",
      "Kevätkonsertti 2025", "Joulukonsertti 2024", "Kevätkonsertti 2024"];

    // Eight fit without a search.
    await setlistButton(singer).click();
    await expect(headings).toHaveText(["Ilman vuotta", "2026", "2025", "2024"]);
    await expect(rows).toHaveText(["Kaikki kappaleet", ...byYear]);
    await expect(singer.getByLabel("Hae setlistaa")).toHaveCount(0);
    // Each row shows its number of songs, and a screen reader hears what the number is.
    await expect(panel.locator("li .count")).toHaveText(["3", ...byYear.map(() => "1")]);
    await expect(panel.getByRole("button", { name: "Kaikki kappaleet, 3 kappaletta", exact: true })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Joulukonsertti 2026, 1 kappale", exact: true })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Uusi setlista" })).toHaveCount(0);
    // Closed by the cross, by Esc and by a tap beside it, nothing is picked.
    await panel.getByRole("button", { name: "Sulje" }).click();
    await expect(panel).toBeHidden();
    await setlistButton(singer).click();
    await singer.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await setlistButton(singer).click();
    await singer.mouse.click(100, 10);
    await expect(panel).toBeHidden();
    await expect(setlistButton(singer)).toHaveText(/^Kaikki kappaleet/);
    await expect(setlistButton(singer)).toHaveAccessibleName("Setlista: Kaikki kappaleet, 3 kappaletta");

    // The ninth brings the search, and the ones opened last.
    await make("Joulukonsertti 2023");
    await singer.reload();
    await pickSetlist(singer, "Kevätkonsertti 2024");
    await pickSetlist(singer, "Joulukonsertti 2023");
    await expect(setlistButton(singer)).toHaveText(/^Joulukonsertti 2023/);
    await expect(setlistButton(singer)).toHaveAccessibleName("Setlista: Joulukonsertti 2023, 1 kappale");
    await singer.reload();
    await setlistButton(singer).click();
    await expect(headings).toHaveText(["Viimeksi avatut", "Ilman vuotta", "2026", "2025", "2024", "2023"]);
    await expect(rows).toHaveText(["Kaikki kappaleet", "Joulukonsertti 2023", "Kevätkonsertti 2024", ...byYear, "Joulukonsertti 2023"]);
    await singer.getByLabel("Hae setlistaa").fill("joulu");
    await expect(rows).toHaveText(["Joulukonsertti 2026", "Joulukonsertti 2025", "Joulukonsertti 2024", "Joulukonsertti 2023"]);
    await singer.getByLabel("Hae setlistaa").fill("2025 kevät");
    await expect(rows).toHaveText(["Kevätkonsertti 2025"]);
    await singer.getByLabel("Hae setlistaa").fill("xyz");
    await expect(panel.getByText("Tällä haulla ei löytynyt setlistaa.")).toBeVisible();
    await singer.getByLabel("Hae setlistaa").fill("kesä");
    await rows.click();
    await expect(panel).toBeHidden();
    await expect(setlistButton(singer)).toHaveText(/^Kesäkiertue 2025/);
    await expect(singer.locator(".songs li .song-title")).toHaveText(["Kokeilulaulu"]);

    // The admin makes a new one from the panel.
    await page.reload();
    await setlistButton(page).click();
    await page.getByRole("dialog", { name: "Setlistat" }).getByRole("button", { name: "Uusi setlista" }).click();
    await expect(page.getByLabel("Setlistan nimi")).toBeVisible();
  } finally {
    for (const id of ids) await postIn(page, "/api/admin/setlists", { choir: "jm", id, delete: true });
  }
});

test("the panel on a 390px phone: no year headings without years, every song again, and a deleted setlist goes (#202)", async ({ page, browser }) => {
  await signInAs(page, "/c/jm", "yllapito@example.com");
  const ids: number[] = [];
  try {
    for (const name of ["Aamu", "Ilta", "Juhla", "Kesä", "Matka", "Pyhä", "Syksy", "Talvi", "Yö"]) {
      const made = await postIn(page, "/api/admin/setlists", { choir: "jm", name, songs: ["kokeilu"] });
      expect(made.status).toBe(200);
      ids.push(made.body.id!);
    }
    const singer = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    await signInAs(singer, "/c/jm", "laulaja@example.com");
    const panel = singer.getByRole("dialog", { name: "Setlistat" });
    const headings = panel.getByRole("heading", { level: 3 });
    await setlistButton(singer).click();
    await expect(panel.locator("li")).toHaveCount(10);
    await expect(headings).toHaveCount(0);
    expect(await singer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await singer.keyboard.press("Escape");

    await pickSetlist(singer, "Ilta");
    await pickSetlist(singer, "Aamu");
    await expect(singer.locator(".songs li a")).toHaveCount(1);
    await pickSetlist(singer, "Kaikki kappaleet");
    await expect(setlistButton(singer)).toHaveText(/^Kaikki kappaleet/);
    await expect(singer.locator(".songs li a")).toHaveCount(3);

    // "Aamu", opened last, is deleted by an admin, and a new one keeps the choir over eight.
    await postIn(page, "/api/admin/setlists", { choir: "jm", id: ids.shift(), delete: true });
    const made = await postIn(page, "/api/admin/setlists", { choir: "jm", name: "Uusi", songs: ["kokeilu"] });
    ids.push(made.body.id!);
    await singer.reload();
    await setlistButton(singer).click();
    await expect(headings.first()).toHaveText("Viimeksi avatut");
    await expect(panel.locator("section").first().locator(".name")).toHaveText(["Ilta"]);
    await expect(panel.getByText("Aamu", { exact: true })).toHaveCount(0);
  } finally {
    for (const id of ids) await postIn(page, "/api/admin/setlists", { choir: "jm", id, delete: true });
  }
});
