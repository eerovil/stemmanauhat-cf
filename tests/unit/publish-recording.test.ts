import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error a plain .mjs script without types
import { contentOf, publishRecording, recordingPlan, rowMismatch } from "../../scripts/recordings/publish-recording.mjs";

const SONG = "songs/jm/kokeilu/20261009T120000Z/";
const TIMING = { version: 1, measures: 4, duration: 22, points: [[1, 1, 0], [3.5, 2, 0]], song_prefix: SONG };

/** D1 in memory with the migrations, and R2 as a map; `lose` drops one upload, as a failed put would. */
function fakeStore(lose?: string, onPut?: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
  db.exec(`INSERT INTO songs (choir, slug, title, prefix, parts, duration, published_at) VALUES ('jm', 'kokeilu', 'Kokeilu', '${SONG}', '[]', 8, '2026-10-09T12:00:00Z')`);
  const objects = new Map<string, Buffer>();
  return {
    db, objects,
    put: async (key: string, data: Buffer) => { onPut?.(db); if (!key.endsWith(lose ?? "\0")) objects.set(key, data); },
    sql: async (sql: string) => { db.exec(sql); },
    query: async (sql: string) => db.prepare(sql).all(),
    list: async (prefix: string) => [...objects].filter(([k]) => k.startsWith(prefix)).map(([key, b]) => ({ key, size: b.length })),
    close: async () => {},
  };
}

const dirs: string[] = [];
function cut(audio = "mp3 bytes") {
  const dir = mkdtempSync(join(tmpdir(), "rec-"));
  dirs.push(dir);
  writeFileSync(join(dir, "audio.mp3"), audio);
  writeFileSync(join(dir, "timing.json"), JSON.stringify(TIMING));
  return dir;
}
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const base = { choir: "jm", slug: "kokeilu", id: "kevatkonsertti-2026", name: "Kevätkonsertti 2026", recordedOn: "2026-05-16", log: () => {} };

describe("recordingPlan", () => {
  const plan = (over: object) => recordingPlan({ ...base, songPrefix: SONG, timing: TIMING, buffers: [Buffer.from("a")], now: new Date(0), ...over });
  it("names the folder by the content and ties the row to the live version", () => {
    const p = plan({});
    expect(p.prefix).toBe(`recordings/jm/kokeilu/kevatkonsertti-2026/${p.content}/`);
    expect(p.row).toMatchObject({ song_prefix: SONG, duration: 22, recorded_on: "2026-05-16" });
  });
  it("puts one on the open list only with --open-list, in the open list's own folder", () => {
    expect(() => plan({ choir: "public" })).toThrow(/add --open-list/);
    expect(() => plan({ choir: "public", asked: true })).toThrow(/add --open-list/);
    expect(() => plan({ openList: true })).toThrow(/for the choir public, not jm/);
    const p = plan({ choir: "public", openList: true });
    expect(p.prefix).toBe(`recordings/public/kokeilu/kevatkonsertti-2026/${p.content}/`);
    expect(p.row).toMatchObject({ choir: "public", song_prefix: SONG });
  });
  it("refuses a song not on the site, a bad date and a timing without points", () => {
    expect(() => plan({ songPrefix: undefined })).toThrow(/not on the site/);
    expect(() => plan({ recordedOn: "16.5.2026" })).toThrow(/YYYY-MM-DD/);
    expect(() => plan({ slug: "a/b" })).toThrow(/bad slug/);
    expect(() => plan({ id: "Kevät" })).toThrow(/bad id/);
    expect(() => plan({ timing: { ...TIMING, points: [] } })).toThrow(/points/);
    expect(() => plan({ timing: { ...TIMING, song_prefix: undefined } })).toThrow(/line it up again/);
  });
  it("refuses a line-up that asked until Eero has listened", () => {
    const timing = { ...TIMING, check: { said: ["cost per frame 0.27", "ASK: bar 3 (40 s) to bar 8 (60 s) ran over 1.5x faster"] } };
    expect(() => plan({ timing })).toThrow(/Eero listens first[\s\S]*ASK: bar 3/);
    expect(plan({ timing, asked: true }).prefix).toMatch(/^recordings\/jm\/kokeilu\//);
    expect(plan({ timing: { ...TIMING, check: { said: ["cost per frame 0.27"] } } }).prefix).toBeTruthy();
  });
  it("takes any slug the site takes", () => {
    expect(plan({ slug: "Laulu_2" }).prefix).toMatch(/^recordings\/jm\/Laulu_2\//);
  });
  it("gives a changed file a new folder", () => {
    expect(contentOf([Buffer.from("a"), Buffer.from("b")])).not.toBe(contentOf([Buffer.from("a"), Buffer.from("c")]));
  });
});

describe("publishRecording", () => {
  it("uploads, writes the row and reads both back", async () => {
    const store = fakeStore();
    const p = await publishRecording(store, { ...base, dir: cut() });
    expect([...store.objects.keys()].sort()).toEqual(["audio.mp3", "timing.json"].map((f) => p.prefix + f));
    expect(store.db.prepare("SELECT prefix, content, song_prefix FROM recordings").get()).toEqual({ prefix: p.prefix, content: p.content, song_prefix: SONG });
  });
  it("leaves the choir's own recording as it was when one goes on the open list, and writes nothing without the flag", async () => {
    const store = fakeStore();
    store.db.exec(`INSERT INTO songs (choir, slug, title, prefix, parts, duration, published_at) VALUES ('public', 'kokeilu', 'Kokeilu', '${SONG}', '[]', 8, '2026-10-09T12:00:00Z')`);
    const dir = cut();
    const own = await publishRecording(store, { ...base, dir });
    await expect(publishRecording(store, { ...base, choir: "public", dir })).rejects.toThrow(/--open-list/);
    expect(store.objects.size).toBe(2);
    const open = await publishRecording(store, { ...base, choir: "public", name: "Esimerkkikuoro", dir, openList: true });
    expect(store.db.prepare("SELECT choir, name, prefix FROM recordings ORDER BY choir").all()).toEqual([
      { choir: "jm", name: base.name, prefix: own.prefix }, { choir: "public", name: "Esimerkkikuoro", prefix: open.prefix }]);
    expect(store.objects.size).toBe(4);
  });
  it("writes no row when a file did not land", async () => {
    const store = fakeStore("timing.json");
    await expect(publishRecording(store, { ...base, dir: cut() })).rejects.toThrow(/timing.json.*no row/);
    expect(store.db.prepare("SELECT COUNT(*) AS n FROM recordings").get()).toEqual({ n: 0 });
  });
  it("replaces the row on a new cut and keeps the old cut's files", async () => {
    const store = fakeStore();
    const first = await publishRecording(store, { ...base, dir: cut("first") });
    const second = await publishRecording(store, { ...base, dir: cut("second") });
    expect(store.db.prepare("SELECT COUNT(*) AS n, MAX(prefix) AS p FROM recordings").get()).toEqual({ n: 1, p: second.prefix });
    expect((await store.list(first.prefix)).length).toBe(2);
  });
  it("writes nothing for a cut whose saved check asked, until --asked", async () => {
    const store = fakeStore();
    const dir = cut();
    writeFileSync(join(dir, "timing.json"), JSON.stringify({ ...TIMING, check: { said: ["ASK: no singing found in the cut"] } }));
    await expect(publishRecording(store, { ...base, dir })).rejects.toThrow(/add --asked:\nASK: no singing found/);
    expect(store.objects.size).toBe(0);
    expect(store.db.prepare("SELECT COUNT(*) AS n FROM recordings").get()).toEqual({ n: 0 });
    const p = await publishRecording(store, { ...base, dir, asked: true });
    expect(store.db.prepare("SELECT prefix FROM recordings").get()).toEqual({ prefix: p.prefix });
  });
  it("refuses a cut lined up with a version republished since, and writes nothing", async () => {
    const store = fakeStore();
    const dir = cut();
    store.db.exec(`UPDATE songs SET prefix = 'songs/jm/kokeilu/20261201T120000Z/'`);
    await expect(publishRecording(store, { ...base, dir })).rejects.toThrow(/line it up again/);
    expect(store.objects.size).toBe(0);
    expect(store.db.prepare("SELECT COUNT(*) AS n FROM recordings").get()).toEqual({ n: 0 });
  });
  it("never overwrites a cut for a version republished while it uploaded, and writes no row", async () => {
    const NEW = "songs/jm/kokeilu/20261201T120000Z/";
    let once = false;
    const store = fakeStore(undefined, (db) => {
      if (once) return;
      once = true;
      db.exec(`UPDATE songs SET prefix = '${NEW}'`);
      db.exec(`INSERT INTO recordings (choir, slug, id, name, recorded_on, song_prefix, prefix, content, duration, published_at)
        VALUES ('jm', 'kokeilu', 'kevatkonsertti-2026', 'Kevätkonsertti 2026', NULL, '${NEW}', 'recordings/jm/kokeilu/kevatkonsertti-2026/newcut/', 'newcut', 22, '2026-12-01T12:00:00Z')`);
    });
    await expect(publishRecording(store, { ...base, dir: cut() })).rejects.toThrow(/republished.*line it up again/);
    expect(store.db.prepare("SELECT song_prefix, content FROM recordings").all()).toEqual([{ song_prefix: NEW, content: "newcut" }]);
  });
});

describe("publish-recording.sh", () => {
  it("gives each run its own copy, so two runs at once never read each other's files", async () => {
    // The run command stands in for the container: it waits, then prints the timing it was given.
    const fake = join(cut(), "run");
    writeFileSync(fake, '#!/usr/bin/env bash\nsleep 1\ncat "${@: -1}/audio.mp3"; echo; cat "${@: -1}/timing.json"\n', { mode: 0o755 });
    const sh = (dir: string) => promisify(execFile)("bash", ["scripts/recordings/publish-recording.sh", "--local", "jm", "kokeilu", "x", "X", "-", dir],
      { env: { ...process.env, PUBLISH_RECORDING_RUN: fake } });
    const a = cut("audio A"), b = cut("audio B");
    writeFileSync(join(b, "timing.json"), JSON.stringify({ ...TIMING, duration: 33 }));
    const first = sh(a);
    await new Promise((r) => setTimeout(r, 300));
    const [ra, rb] = await Promise.all([first, sh(b)]);
    // Each run's staged pair: its own audio with its own timing.
    const pair = (out: string) => { const [audio, timing] = out.split("\n"); return [audio, JSON.parse(timing!).duration]; };
    expect(pair(ra.stdout)).toEqual(["audio A", 22]);
    expect(pair(rb.stdout)).toEqual(["audio B", 33]);
    expect(readdirSync(".wrangler").filter((f) => f.startsWith("publish-recording."))).toEqual([]);
  }, 20_000);
  it("passes the flags on to the publisher", async () => {
    const fake = join(cut(), "run");
    writeFileSync(fake, '#!/usr/bin/env bash\necho "$@"\n', { mode: 0o755 });
    const { stdout } = await promisify(execFile)("bash", ["scripts/recordings/publish-recording.sh", "--local", "jm", "kokeilu", "x", "X", "-", cut(), "--asked", "--open-list"],
      { env: { ...process.env, PUBLISH_RECORDING_RUN: fake } });
    expect(stdout.trim()).toMatch(/publish-recording\.mjs --local jm kokeilu x X - \S+ --asked --open-list$/);
  });
});

describe("rowMismatch", () => {
  it("names what differs", () => {
    expect(rowMismatch({ a: "x", d: 1 }, { a: "x", d: 1.0000001 })).toEqual([]);
    expect(rowMismatch({ a: "x" }, { a: "y" })).toEqual(["a: wrote x, read y"]);
    expect(rowMismatch({ a: "x" }, undefined)).toEqual(["no row"]);
  });
});
