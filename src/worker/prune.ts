/**
 * Old song versions in R2 (#184). Every publish writes a new folder
 * `songs/<choir>/<slug>/<version>/` and points D1 at it; the old folders stayed,
 * 3.7 GB of 5.9 GB. This decides which version folders go. Both the one-off
 * script (scripts/prune-song-versions.mjs) and the Worker's hourly run use it.
 *
 * Per folder `songs/<choir>/<slug>/` a version is kept when
 *  - a D1 row names it: `songs.prefix` (live) or `recordings.song_prefix`;
 *  - it is the fallback: the newest *usable* version older than the folder's
 *    newest live one (in a folder no row names: its newest usable version);
 *  - any of its files was uploaded within GRACE_MS. Every publisher points D1
 *    at its new version minutes after uploading it, so a version that can still
 *    go live always has a fresh file and is never deleted, in whatever order
 *    publishes land. The admin move copies to a fresh folder for the same reason.
 * Everything else under `songs/` is deleted; nothing outside it is listed.
 *
 * A version is *usable* when it has its manifest, score, MIDI and timing and
 * every part file its manifest names (a failed sung upload, or a folder half
 * deleted by an earlier run, is not). Only the fallback's candidates have their
 * manifest read, newest first.
 *
 * Written without TypeScript-only syntax beyond types, so Node runs it as is.
 */

export const SONGS = "songs/";
export const GRACE_MS = 7 * 24 * 3600 * 1000;
/** The most manifests one run reads; folders past it are left alone (the Worker's subrequest limit is 1000). */
export const MANIFEST_READS = 600;

export interface StoredObject {
  key: string;
  size: number;
  /** Upload time, ms since 1970. */
  uploaded: number;
}

export interface Version {
  prefix: string;
  size: number;
  keys: string[];
  /** Newest upload among its files, ms. */
  uploaded: number;
  /** Why it stays; undefined when it goes. */
  keep?: "live" | "recording" | "fallback" | "recent" | "unchecked";
}

export interface PrunePlan {
  versions: Version[];
  /** Every key to delete. */
  deletes: string[];
  deleteBytes: number;
  keepBytes: number;
  manifestReads: number;
}

const REQUIRED = ["manifest.json", "score.musicxml", "score.mid", "timing.json"];

/** The version folders under `songs/`, grouped by song folder. Keys not at `songs/<c>/<s>/<v>/<file>` are ignored. */
export function groupVersions(objects: StoredObject[]): Map<string, Version[]> {
  // indexOf, not split: a choir's folder holds thousands of keys, and the Worker has a small CPU budget.
  const folders = new Map<string, Version[]>();
  const byPrefix = new Map<string, Version>();
  for (const o of objects) {
    if (!o.key.startsWith(SONGS)) continue;
    const a = o.key.indexOf("/", SONGS.length);
    const b = a < 0 ? -1 : o.key.indexOf("/", a + 1);
    const c = b < 0 ? -1 : o.key.indexOf("/", b + 1);
    if (c < 0 || a === SONGS.length || b === a + 1 || c === b + 1 || c === o.key.length - 1) continue;
    const prefix = o.key.slice(0, c + 1);
    let v = byPrefix.get(prefix);
    if (!v) {
      v = { prefix, size: 0, keys: [], uploaded: 0 };
      byPrefix.set(prefix, v);
      const folder = o.key.slice(0, b + 1);
      const list = folders.get(folder);
      if (list) list.push(v);
      else folders.set(folder, [v]);
    }
    v.size += o.size;
    v.keys.push(o.key);
    if (o.uploaded > v.uploaded) v.uploaded = o.uploaded;
  }
  // Newest first: a version's name is its UTC publish time, 20261009T120000Z.
  for (const list of folders.values()) list.sort((a, b) => (a.prefix < b.prefix ? 1 : a.prefix > b.prefix ? -1 : 0));
  return folders;
}

/** Whether `version` has every file a player needs, per its own manifest (`null` when it has none or it is not JSON). */
export function usable(version: Version, manifest: unknown): boolean {
  const names = new Set(version.keys.map((k) => k.slice(version.prefix.length)));
  if (!REQUIRED.every((f) => names.has(f))) return false;
  if (manifest === null || typeof manifest !== "object") return false;
  const m = manifest as { score?: unknown; timing?: unknown; midi?: unknown; parts?: unknown };
  for (const f of [m.score, m.timing, m.midi]) if (typeof f === "string" && !names.has(f)) return false;
  if (!Array.isArray(m.parts)) return false;
  for (const p of m.parts) {
    const file = (p as { file?: unknown } | null)?.file;
    if (typeof file === "string" && !names.has(file)) return false;
  }
  return true;
}

/**
 * What to keep and delete. `live` and `recorded` are the prefixes D1 names,
 * read *after* the listing. `readManifest` fetches a version's parsed manifest.json:
 * null when it is missing or not JSON, a throw when the read itself failed
 * (null when missing or unreadable). Throws, deleting nothing, when the inputs
 * look incomplete: no live rows, or a live version missing from the listing.
 */
export async function prunePlan(objects: StoredObject[], live: Set<string>, recorded: Set<string>, now: number,
  readManifest: (prefix: string) => Promise<unknown>,
  { grace = GRACE_MS, maxReads = MANIFEST_READS, scope = SONGS } = {}): Promise<PrunePlan> {
  if (live.size === 0) throw new Error("D1 named no live song versions; deleting nothing");
  const folders = groupVersions(objects);
  const listed = new Set([...folders.values()].flat().map((v) => v.prefix));
  // `objects` are the listing of `scope` (all of songs/, or one choir's songs/<choir>/).
  if (!scope.startsWith(SONGS) || !scope.endsWith("/")) throw new Error(`bad scope ${scope}`);
  const songLive = [...live].filter((p) => p.startsWith(scope));
  const missing = songLive.filter((p) => !listed.has(p));
  if (missing.length > 0) throw new Error(`${missing.length} live version(s) missing from the listing (${missing[0]}); deleting nothing`);

  let reads = 0;
  for (const versions of folders.values()) {
    for (const v of versions) {
      if (live.has(v.prefix)) v.keep = "live";
      else if (recorded.has(v.prefix)) v.keep = "recording";
      else if (now - v.uploaded < grace) v.keep = "recent";
    }
    const newestLive = versions.find((v) => live.has(v.prefix));
    const older = versions.filter((v) => !newestLive || v.prefix < newestLive.prefix);
    // Not checked this run (out of reads, or a read failed): keep it and every older one in the folder.
    const keepFrom = (v: Version) => { for (const rest of older.slice(older.indexOf(v))) rest.keep ??= "unchecked"; };
    for (const v of older) {
      if (reads >= maxReads) {
        keepFrom(v);
        break;
      }
      reads++;
      let manifest: unknown;
      try {
        manifest = await readManifest(v.prefix);
      } catch {
        // An R2 or API error says nothing about the version: never let it pick the fallback.
        keepFrom(v);
        break;
      }
      if (usable(v, manifest)) {
        v.keep ??= "fallback";
        break;
      }
    }
  }
  const all = [...folders.values()].flat();
  const gone = all.filter((v) => !v.keep);
  return {
    versions: all,
    deletes: gone.flatMap((v) => v.keys),
    deleteBytes: gone.reduce((a, v) => a + v.size, 0),
    keepBytes: all.filter((v) => v.keep).reduce((a, v) => a + v.size, 0),
    manifestReads: reads,
  };
}

/** The prefixes D1 names: live song versions, and the versions recordings were lined up with. */
export async function referencedPrefixes(db: D1Database): Promise<{ live: Set<string>; recorded: Set<string> }> {
  const [songs, recordings] = await db.batch<{ prefix: string }>([
    db.prepare("SELECT prefix FROM songs"),
    db.prepare("SELECT song_prefix AS prefix FROM recordings"),
  ]);
  return {
    live: new Set(songs!.results.map((r) => r.prefix)),
    recorded: new Set(recordings!.results.map((r) => r.prefix)),
  };
}

/** Parsed JSON, or null when it is not JSON: a corrupt manifest is a missing one. */
export function parseManifest(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The choir folder an hourly run prunes: the folders under `songs/` in turn, one an
 * hour, so each run lists only part of the bucket. `folders` are `songs/<choir>/`,
 * as R2 lists them (not the choirs table: a folder of a choir no longer there is pruned too).
 */
export function scopeForHour(folders: string[], now: number): string | null {
  if (folders.length === 0) return null;
  const sorted = [...folders].sort();
  return sorted[Math.floor(now / 3600_000) % sorted.length]!;
}

/** The choir folders under `songs/`: `songs/jm/`, … */
export async function choirFolders(bucket: R2Bucket): Promise<string[]> {
  const folders: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: SONGS, delimiter: "/", cursor });
    folders.push(...page.delimitedPrefixes);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return folders;
}

/**
 * The Worker's run for one choir folder (`scope`, `songs/<choir>/`): list, read
 * D1, plan, delete in batches of 1000. One choir at a time keeps a run inside the
 * Workers CPU limit; a failure leaves the rest for its next turn.
 */
export async function pruneSongVersions(env: { DB: D1Database; SONGS: R2Bucket }, scope: string, now = Date.now()): Promise<PrunePlan> {
  const objects: StoredObject[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.SONGS.list({ prefix: scope, cursor });
    objects.push(...page.objects.map((o) => ({ key: o.key, size: o.size, uploaded: o.uploaded.getTime() })));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const { live, recorded } = await referencedPrefixes(env.DB);
  const plan = await prunePlan(objects, live, recorded, now, async (prefix) => {
    const object = await env.SONGS.get(prefix + "manifest.json");
    return object ? parseManifest(await object.text()) : null;
  }, { scope });
  for (let i = 0; i < plan.deletes.length; i += 1000) await env.SONGS.delete(plan.deletes.slice(i, i + 1000));
  return plan;
}
