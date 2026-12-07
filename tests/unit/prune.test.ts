import { describe, expect, it } from "vitest";
import { prunePlan, pruneSongVersions, scopeForHour, type StoredObject } from "../../src/worker/prune";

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
    expect([0, 1, 2, 3].map((h) => scopeForHour(["jm", "public", "joy"], h * hour)))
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
