// Publish one song's cut of a concert recording (eerovil/eeron-omat-taskit#344) to the site's
// R2 and D1. Run it through scripts/recordings/publish-recording.sh, which puts the folder where
// the container sees it.
//
//   node scripts/recordings/publish-recording.mjs --local|--remote <choir> <slug> <id> <name> <recorded-on|-> <dir> [--asked] [--open-list]
//
// A cut whose line-up asked (an `ASK:` line in timing.json's check) is refused until Eero has
// listened to it and said it is right: then add --asked.
//
// The open list (choir `public`) is open to everyone, and a concert is the choir's own: it is refused
// without --open-list, which is for the one recording Eero asked to have there (#204).
//
// <dir> holds what song-app's align.py wrote: audio.mp3 and timing.json (recording seconds).
// The files go to recordings/<choir>/<slug>/<id>/<content>/, a folder named by their hash, so a
// fixed cut gets a new address. Then one D1 row points the song at it, tied to the song version
// live now (songs.prefix): republishing the song hides the recording until it is lined up again.
// Everything is read back after: each file's size under the prefix, and the row's prefix,
// content and details. An older cut's files stay in R2: nothing here deletes, so two runs at once
// can never remove the other's files (review of stemmanauhat-cf#164).
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareStore, localStore, quote } from "../publish-songs.mjs";

export const FILES = ["audio.mp3", "timing.json"];
const TYPES = { "audio.mp3": "audio/mpeg", "timing.json": "application/json" };
const NAME = /^[a-z0-9][a-z0-9-]{0,60}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The hash that names a cut's folder: both files, in order. */
export function contentOf(buffers) {
  const hash = createHash("sha256");
  for (const b of buffers) hash.update(createHash("sha256").update(b).digest());
  return hash.digest("hex").slice(0, 12);
}

/** What goes up and the row that points at it. Throws on anything that should not be published. */
export function recordingPlan({ choir, slug, id, name, recordedOn, songPrefix, timing, buffers, now, asked = false, openList = false }) {
  if (choir === "public" && !openList) {
    throw new Error("everyone can hear the open list: only when Eero asked for this recording there, add --open-list");
  }
  if (choir !== "public" && openList) throw new Error(`--open-list is for the choir public, not ${choir}`);
  for (const [what, value] of [["choir", choir], ["id", id]]) {
    if (!NAME.test(value)) throw new Error(`bad ${what}: ${value}`);
  }
  // The song's slug as publish-songs.mjs allows it, so every song on the site can get a recording.
  if (!slug || slug.includes("/")) throw new Error(`bad slug: ${slug}`);
  if (!name.trim()) throw new Error("the recording needs a name");
  if (recordedOn !== null && !DAY.test(recordedOn)) throw new Error(`recorded-on is YYYY-MM-DD: ${recordedOn}`);
  if (!songPrefix) throw new Error(`${choir}/${slug} is not on the site`);
  // align.py writes the version it lined the cut up with; a song republished since then has bars
  // the cut was never matched against.
  if (timing?.song_prefix !== songPrefix) {
    throw new Error(`lined up with ${timing?.song_prefix ?? "an unknown version"}, but ${songPrefix} is live now: line it up again`);
  }
  const asks = (timing.check?.said ?? []).filter((line) => String(line).startsWith("ASK:"));
  if (asks.length > 0 && !asked) {
    throw new Error(`the line-up asked, so Eero listens first; once he says it is right, add --asked:\n${asks.join("\n")}`);
  }
  if (timing.version !== 1 || !Array.isArray(timing.points) || timing.points.length === 0) throw new Error("timing.json is not version 1 with points");
  const duration = Number(timing.duration);
  if (!(duration > 0)) throw new Error("timing.json has no duration");
  const content = contentOf(buffers);
  const prefix = `recordings/${choir}/${slug}/${id}/${content}/`;
  const row = { choir, slug, id, name: name.trim(), recorded_on: recordedOn, song_prefix: songPrefix, prefix, content, duration,
    published_at: now.toISOString() };
  const cols = Object.keys(row);
  // The row goes in only while the version it was lined up with is still live, checked in the same
  // statement: a republish (and a newer cut) between the first read and this write is never overwritten.
  const sql = `INSERT INTO recordings (${cols.join(", ")}) SELECT ${cols.map((c) => (row[c] === null ? "NULL" : typeof row[c] === "number" ? String(row[c]) : quote(row[c]))).join(", ")}
  WHERE EXISTS (SELECT 1 FROM songs WHERE choir = ${quote(choir)} AND slug = ${quote(slug)} AND prefix = ${quote(songPrefix)})
  ON CONFLICT (choir, slug, id) DO UPDATE SET ${cols.filter((c) => !["choir", "slug", "id"].includes(c)).map((c) => `${c} = excluded.${c}`).join(", ")};`;
  return { prefix, content, row, sql };
}

/** What differs between the row read back and the one written; empty when they match. */
export function rowMismatch(want, got) {
  if (!got) return ["no row"];
  return Object.keys(want).filter((k) => (typeof want[k] === "number" ? Math.abs(Number(got[k]) - want[k]) > 1e-6 : got[k] !== want[k]))
    .map((k) => `${k}: wrote ${want[k]}, read ${got[k]}`);
}

export async function publishRecording(store, { choir, slug, id, name, recordedOn, dir, asked = false, openList = false, log = console.log, now = new Date() }) {
  const buffers = FILES.map((f) => readFileSync(join(dir, f)));
  const timing = JSON.parse(buffers[1].toString("utf8"));
  const [song] = await store.query(`SELECT prefix FROM songs WHERE choir = ${quote(choir)} AND slug = ${quote(slug)}`);
  const plan = recordingPlan({ choir, slug, id, name, recordedOn, songPrefix: song?.prefix, timing, buffers, now, asked, openList });
  for (const [i, f] of FILES.entries()) await store.put(plan.prefix + f, buffers[i], TYPES[f]);
  // Read the files back before any row points at them.
  const sizes = new Map((await store.list(plan.prefix)).map((o) => [o.key, o.size]));
  const bad = FILES.filter((f, i) => sizes.get(plan.prefix + f) !== buffers[i].length);
  if (bad.length > 0) throw new Error(`not in R2 as written: ${bad.join(", ")} (no row written)`);
  await store.sql(plan.sql);
  const [got] = await store.query(`SELECT * FROM recordings WHERE choir = ${quote(choir)} AND slug = ${quote(slug)} AND id = ${quote(id)}`);
  const wrong = rowMismatch(plan.row, got);
  if (wrong.length > 0) {
    const [live] = await store.query(`SELECT prefix FROM songs WHERE choir = ${quote(choir)} AND slug = ${quote(slug)}`);
    if (live?.prefix !== plan.row.song_prefix) throw new Error(`${choir}/${slug} was republished as ${live?.prefix ?? "nothing"} meanwhile; no row written: line it up again`);
    throw new Error(`the row read back differs: ${wrong.join("; ")}`);
  }
  log(`published ${name} for ${choir}/${slug} (${plan.prefix}, ${plan.row.duration.toFixed(1)} s, lined up with ${plan.row.song_prefix})`);
  return plan;
}

async function main(args) {
  // The flags come last, in any order.
  const rest = [...args];
  const flags = new Set();
  while (["--asked", "--open-list"].includes(rest.at(-1))) flags.add(rest.pop());
  const [where, choir, slug, id, name, recordedOn, dir] = rest;
  if (!["--local", "--remote"].includes(where ?? "") || rest.length !== 7) {
    console.error("usage: publish-recording.mjs --local|--remote <choir> <slug> <id> <name> <recorded-on|-> <dir> [--asked] [--open-list]");
    process.exit(2);
  }
  for (const f of FILES) statSync(join(dir, f));
  const store = where === "--local" ? await localStore() : cloudflareStore(process.env);
  try {
    await publishRecording(store, { choir, slug, id, name, recordedOn: recordedOn === "-" ? null : recordedOn, dir,
      asked: flags.has("--asked"), openList: flags.has("--open-list") });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await store.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
