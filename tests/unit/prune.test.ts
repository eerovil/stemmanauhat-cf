import { describe, expect, it } from "vitest";
// @ts-expect-error a plain .mjs script without types
import { prune } from "../../scripts/prune-song-versions.mjs";
import { parseManifest, prunePlan, pruneSongVersions, scopeForHour, type StoredObject } from "../../src/worker/prune";

const DAY = 24 * 3600 * 1000;
const NOW = Date.parse("2026-12-07T12:00:00Z");
const OLD = NOW - 30 * DAY;

/** A version folder's files: the core four, plus each part file named. */
function version(prefix: string, { uploaded = OLD, parts = ["parts/1-Tenori.mp3"], drop = [] as string[] } = {}) {
  const names = ["manifest.json", "score.musicxml", "score.mid", "timing.json", ...parts].filter((n) => !drop.includes(n));
  const objects: StoredObject[] = names.map((n) => ({ key: prefix + n, size: 100, uploaded }));
  const manifest = { score: "score.musicxml", timing: "timing.json", midi: "score.mid", parts: parts.map((file) => ({ name: "T", file })) };
  return { objects, manifest: drop.includes("manifest.json") ? null : manifest };
}

async function plan(folders: Record<string, ReturnType<typeof version>>, live: string[], recorded: string[] = [], opts = {}) {
  const objects = Object.values(folders).flatMap((v) => v.objects);
  const reads: string[] = [];
  const result = await prunePlan(objects, new Set(live), new Set(recorded), NOW, async (prefix) => {
    reads.push(prefix);
    return folders[prefix]?.manifest ?? null;
  }, opts);
  const keep = Object.fromEntries(result.versions.map((v) => [v.prefix, v.keep ?? "delete"]));
  return { result, keep, reads };
}

const p = (v: string, folder = "songs/jm/laulu/") => `${folder}${v}/`;

describe("prunePlan", () => {
  it("keeps the live version and the newest earlier one, and deletes the rest", async () => {
    const { keep, result } = await plan({
      [p("20261001T000000Z")]: version(p("20261001T000000Z")),
      [p("20261002T000000Z")]: version(p("20261002T000000Z")),
      [p("20261003T000000Z")]: version(p("20261003T000000Z")),
    }, [p("20261003T000000Z")]);
    expect(keep).toEqual({
      [p("20261003T000000Z")]: "live",
      [p("20261002T000000Z")]: "fallback",
      [p("20261001T000000Z")]: "delete",
    });
    expect(result.deletes).toHaveLength(5);
    expect(result.deletes.every((k) => k.startsWith(p("20261001T000000Z")))).toBe(true);
    expect(result.deleteBytes).toBe(500);
  });

  it("keeps a version a recording was lined up with", async () => {
    const { keep } = await plan({
      [p("20261001T000000Z")]: version(p("20261001T000000Z")),
      [p("20261002T000000Z")]: version(p("20261002T000000Z")),
      [p("20261003T000000Z")]: version(p("20261003T000000Z")),
    }, [p("20261003T000000Z")], [p("20261001T000000Z")]);
    expect(keep[p("20261001T000000Z")]).toBe("recording");
    expect(keep[p("20261002T000000Z")]).toBe("fallback");
  });

  it("never deletes a version with a file younger than the grace period, whatever its name", async () => {
    // An upload still waiting for its D1 row, named older than the live one.
    const { keep } = await plan({
      [p("20261001T000000Z")]: version(p("20261001T000000Z"), { uploaded: NOW - 2 * DAY }),
      [p("20261002T000000Z")]: version(p("20261002T000000Z")),
      [p("20261003T000000Z")]: version(p("20261003T000000Z")),
      [p("20261004T000000Z")]: version(p("20261004T000000Z"), { uploaded: NOW - 1000 }),
    }, [p("20261003T000000Z")]);
    expect(keep[p("20261004T000000Z")]).toBe("recent");
    expect(keep[p("20261001T000000Z")]).toBe("recent");
    expect(keep[p("20261002T000000Z")]).toBe("fallback");
  });

  it("skips a failed sung upload (a part file missing) as the fallback, and deletes it once old", async () => {
    const { keep } = await plan({
      [p("20261001T000000Z")]: version(p("20261001T000000Z")),
      [p("20261002T000000Z")]: version(p("20261002T000000Z"), { parts: ["parts/1-Tenori.mp3", "parts/2-Basso.mp3"], drop: ["parts/2-Basso.mp3"] }),
      [p("20261003T000000Z")]: version(p("20261003T000000Z")),
    }, [p("20261003T000000Z")]);
    expect(keep[p("20261002T000000Z")]).toBe("delete");
    expect(keep[p("20261001T000000Z")]).toBe("fallback");
  });

  it("skips a half-deleted or manifest-less version as the fallback", async () => {
    const { keep } = await plan({
      [p("20261001T000000Z")]: version(p("20261001T000000Z")),
      [p("20261002T000000Z")]: version(p("20261002T000000Z"), { drop: ["manifest.json"] }),
      [p("20261003T000000Z")]: version(p("20261003T000000Z"), { drop: ["score.mid"] }),
      [p("20261004T000000Z")]: version(p("20261004T000000Z")),
    }, [p("20261004T000000Z")]);
    expect(keep[p("20261003T000000Z")]).toBe("delete");
    expect(keep[p("20261002T000000Z")]).toBe("delete");
    expect(keep[p("20261001T000000Z")]).toBe("fallback");
  });

  it("does not let failed newer uploads push out the live version's fallback", async () => {
    const { keep } = await plan({
      [p("20261001T000000Z")]: version(p("20261001T000000Z")),
      [p("20261002T000000Z")]: version(p("20261002T000000Z")),
      [p("20261005T000000Z")]: version(p("20261005T000000Z"), { drop: ["timing.json"] }),
      [p("20261006T000000Z")]: version(p("20261006T000000Z"), { drop: ["score.musicxml"] }),
    }, [p("20261002T000000Z")]);
    expect(keep).toEqual({
      [p("20261006T000000Z")]: "delete",
      [p("20261005T000000Z")]: "delete",
      [p("20261002T000000Z")]: "live",
      [p("20261001T000000Z")]: "fallback",
    });
  });

  it("keeps the newest usable version of a folder no row names", async () => {
    const other = "songs/public/laulu/";
    const { keep } = await plan({
      [p("20261001T000000Z", other)]: version(p("20261001T000000Z", other)),
      [p("20261002T000000Z", other)]: version(p("20261002T000000Z", other)),
      [p("20261003T000000Z")]: version(p("20261003T000000Z")),
    }, [p("20261003T000000Z")]);
    expect(keep[p("20261002T000000Z", other)]).toBe("fallback");
    expect(keep[p("20261001T000000Z", other)]).toBe("delete");
  });

  it("keeps a live version of another list in this folder (one copy for several lists)", async () => {
    const { keep } = await plan({
      [p("20261001T000000Z")]: version(p("20261001T000000Z")),
      [p("20261002T000000Z")]: version(p("20261002T000000Z")),
      [p("20261003T000000Z")]: version(p("20261003T000000Z")),
    }, [p("20261003T000000Z"), p("20261001T000000Z")]);
    expect(keep[p("20261001T000000Z")]).toBe("live");
    expect(keep[p("20261002T000000Z")]).toBe("fallback");
  });

  it("keeps everything older it could not check when out of manifest reads", async () => {
    const { keep, reads } = await plan({
      [p("20261001T000000Z")]: version(p("20261001T000000Z")),
      [p("20261002T000000Z")]: version(p("20261002T000000Z")),
      [p("20261003T000000Z")]: version(p("20261003T000000Z")),
    }, [p("20261003T000000Z")], [], { maxReads: 0 });
    expect(reads).toEqual([]);
    expect(keep[p("20261002T000000Z")]).toBe("unchecked");
    expect(keep[p("20261001T000000Z")]).toBe("unchecked");
  });

  it("ignores keys outside songs/<choir>/<slug>/<version>/", async () => {
    const { result } = await plan({
      [p("20261002T000000Z")]: version(p("20261002T000000Z")),
      x: { objects: [{ key: "songs/.choirs.json", size: 1, uploaded: OLD }], manifest: null },
    }, [p("20261002T000000Z")]);
    expect(result.deletes).toEqual([]);
  });

  it("keeps a version whose manifest read failed, and every older one, for this run", async () => {
    const folders = {
      [p("20261001T000000Z")]: version(p("20261001T000000Z")),
      [p("20261002T000000Z")]: version(p("20261002T000000Z")),
      [p("20261003T000000Z")]: version(p("20261003T000000Z")),
    };
    const objects = Object.values(folders).flatMap((v) => v.objects);
    const result = await prunePlan(objects, new Set([p("20261003T000000Z")]), new Set(), NOW, async (prefix) => {
      if (prefix === p("20261002T000000Z")) throw new Error("R2 said 503");
      return folders[prefix]!.manifest;
    });
    expect(Object.fromEntries(result.versions.map((v) => [v.prefix, v.keep]))).toEqual({
      [p("20261003T000000Z")]: "live",
      [p("20261002T000000Z")]: "unchecked",
      [p("20261001T000000Z")]: "unchecked",
    });
    expect(result.deletes).toEqual([]);
  });

  it("deletes nothing when D1 names no live versions", async () => {
    await expect(plan({ [p("20261001T000000Z")]: version(p("20261001T000000Z")) }, [])).rejects.toThrow(/no live/);
  });

  it("deletes nothing when a live version is missing from the listing", async () => {
    await expect(plan({ [p("20261001T000000Z")]: version(p("20261001T000000Z")) },
      [p("20261001T000000Z"), p("20261009T000000Z")])).rejects.toThrow(/missing from the listing/);
  });
});

describe("one choir at a time", () => {
  it("checks only the live versions inside the folder listed", async () => {
    const jm = version(p("20261001T000000Z"));
    // naiskuoro's live version is not in jm's listing, and that is fine.
    const result = await prunePlan(jm.objects, new Set([p("20261001T000000Z"), "songs/naiskuoro/x/20261001T000000Z/"]),
      new Set(), NOW, async () => jm.manifest, { scope: "songs/jm/" });
    expect(result.deletes).toEqual([]);
  });

  it("takes the choirs in turn, one an hour", () => {
    const hour = 3600_000;
    expect([0, 1, 2, 3].map((h) => scopeForHour(["songs/jm/", "songs/public/", "songs/joy/"], h * hour)))
      .toEqual(["songs/jm/", "songs/joy/", "songs/public/", "songs/jm/"]);
    expect(scopeForHour([], 0)).toBeNull();
  });

  it("lists, plans and deletes through the Worker's bindings", async () => {
    const v1 = version(p("20261001T000000Z")), v2 = version(p("20261002T000000Z")), v3 = version(p("20261003T000000Z"));
    const objects = [...v1.objects, ...v2.objects, ...v3.objects];
    const deleted: string[] = [];
    const listed: string[] = [];
    const songs = {
      async list({ prefix }: { prefix: string }) {
        listed.push(prefix);
        return { truncated: false, objects: objects.filter((o) => o.key.startsWith(prefix))
          .map((o) => ({ key: o.key, size: o.size, uploaded: new Date(o.uploaded) })) };
      },
      async get(key: string) {
        return { text: async () => JSON.stringify(v2.manifest), key };
      },
      async delete(keys: string[]) { deleted.push(...keys); },
    };
    const db = {
      prepare: (sql: string) => sql,
      async batch(sqls: string[]) {
        return sqls.map((sql) => ({ results: sql.includes("FROM songs") ? [{ prefix: p("20261003T000000Z") }] : [] }));
      },
    };
    const plan = await pruneSongVersions({ DB: db as unknown as D1Database, SONGS: songs as unknown as R2Bucket }, "songs/jm/", NOW);
    expect(listed).toEqual(["songs/jm/"]);
    expect(deleted).toEqual(v1.objects.map((o) => o.key));
    expect(plan.versions.find((v) => v.prefix === p("20261002T000000Z"))?.keep).toBe("fallback");
  });
});

describe("the one-off script", () => {
  const v1 = version(p("20261001T000000Z")), v2 = version(p("20261002T000000Z")), v3 = version(p("20261003T000000Z"));
  const store = (lastModified: (o: StoredObject) => string | undefined, deleted: string[] = []) => ({
    list: async () => [...v1.objects, ...v2.objects, ...v3.objects]
      .map((o) => ({ key: o.key, size: o.size, last_modified: lastModified(o) })),
    query: async (sql: string) => (sql.includes("FROM songs") ? [{ prefix: p("20261003T000000Z") }] : []),
    get: async () => JSON.stringify(v2.manifest),
    delete: async (key: string) => { deleted.push(key); },
  });

  it("prints but deletes nothing without --apply, and deletes with it", async () => {
    const deleted: string[] = [];
    const lines: string[] = [];
    const s = store((o) => new Date(o.uploaded).toISOString(), deleted);
    await prune(s, { log: (l: string) => lines.push(l), now: NOW });
    expect(deleted).toEqual([]);
    expect(lines).toContain(`delete ${p("20261001T000000Z")} (0.0 MB)`);
    const waits: number[] = [];
    await prune(s, { apply: true, log: () => {}, now: NOW, pace: async (ms: number) => { waits.push(ms); } });
    expect(deleted.sort()).toEqual(v1.objects.map((o) => o.key).sort());
    // Paced under the Cloudflare API's 4 requests a second, one manifest read or delete at a time.
    const reads = 1; // v2's manifest: usable, so it is the fallback
    expect(waits).toHaveLength(reads + deleted.length - 1);
    expect(waits.every((ms) => ms >= 250)).toBe(true);
  });

  it("stops at a delete that fails, leaving the rest for the next run", async () => {
    const deleted: string[] = [];
    const s = { ...store((o) => new Date(o.uploaded).toISOString(), deleted),
      delete: async (key: string) => { if (deleted.length === 1) throw new Error("429"); deleted.push(key); } };
    await expect(prune(s, { apply: true, log: () => {}, now: NOW, pace: async () => {} })).rejects.toThrow("429");
    expect(deleted).toHaveLength(1);
  });

  it("keeps a version whose upload time it cannot read", async () => {
    const plan = await prune(store(() => undefined), { log: () => {}, now: NOW });
    expect(plan.deletes).toEqual([]);
  });

  it("reads a manifest that is not JSON as a missing one", () => {
    expect(parseManifest("{nope")).toBeNull();
    expect(parseManifest('{"parts": []}')).toEqual({ parts: [] });
  });
});
