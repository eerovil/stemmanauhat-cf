// Delete old song versions from R2 (#184), by the rule in src/worker/prune.ts: each
// song keeps its live version, its newest usable earlier version, every version a
// recording was lined up with, and anything uploaded in the last 7 days. The Worker
// runs the same rule every hour, one choir at a time; this is for a look first, or a cleanup now.
//
//   ./scripts/run.sh --cloudflare node scripts/prune-song-versions.mjs            # print what it would delete
//   ./scripts/run.sh --cloudflare node scripts/prune-song-versions.mjs --apply    # delete it
//   ./scripts/run.sh --cloudflare node scripts/prune-song-versions.mjs --list     # also print every version
//
// Only `songs/` is listed; recordings/, sound/ and requests/ are never touched.
import { fileURLToPath } from "node:url";
import { parseManifest, prunePlan, SONGS } from "../src/worker/prune.ts";
import { cloudflareStore } from "./publish-songs.mjs";

const GB = (bytes) => `${(bytes / 1e9).toFixed(2)} GB`;

/**
 * The Cloudflare API allows 1,200 requests per 5 minutes per user (4 a second), shared with
 * song-app's publishes; 8 deletes at a time hit it after about 1,000 files (#184). One request
 * (manifest read or delete) every 300 ms is 1,000 per 5 minutes, leaving room for the listing,
 * D1 and publishes: 4,000 files take about 20 minutes.
 */
const REQUEST_EVERY_MS = 300;
export async function prune(store, { apply = false, list = false, log = console.log, now = Date.now(),
  pace = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  // A time that does not parse counts as now: the version is then kept as recent, never deleted on a guess.
  const objects = (await store.list(SONGS)).map((o) => {
    const uploaded = Date.parse(o.last_modified);
    return { key: o.key, size: o.size, uploaded: Number.isNaN(uploaded) ? now : uploaded };
  });
  // D1 after the listing: a version that goes live after this read has fresh files.
  const [live, recorded] = await Promise.all([
    store.query("SELECT prefix FROM songs").then((rows) => new Set(rows.map((r) => r.prefix))),
    store.query("SELECT song_prefix AS prefix FROM recordings").then((rows) => new Set(rows.map((r) => r.prefix))),
  ]);
  // Every manifest read and delete waits its turn behind the one before.
  let requests = 0;
  const paced = async () => { if (requests++ > 0) await pace(REQUEST_EVERY_MS); };
  const plan = await prunePlan(objects, live, recorded, now, async (prefix) => {
    await paced();
    const text = await store.get(prefix + "manifest.json");
    return text === null ? null : parseManifest(text);
  });
  const gone = plan.versions.filter((v) => !v.keep);
  for (const v of plan.versions) {
    if (!v.keep) log(`delete ${v.prefix} (${(v.size / 1e6).toFixed(1)} MB)`);
    else if (list) log(`keep   ${v.prefix} (${v.keep})`);
  }
  const reasons = {};
  for (const v of plan.versions) if (v.keep) reasons[v.keep] = (reasons[v.keep] ?? 0) + 1;
  log(`${plan.versions.length} versions: delete ${gone.length} (${GB(plan.deleteBytes)}, ${plan.deletes.length} files),`
    + ` keep ${plan.versions.length - gone.length} (${GB(plan.keepBytes)}: ${Object.entries(reasons).map(([k, n]) => `${n} ${k}`).join(", ")})`);
  if (!apply) {
    log("dry run: nothing deleted. Run again with --apply to delete.");
    return plan;
  }
  // One at a time, paced. A failure stops the run: what is left is unreferenced and
  // unserved, and the next run (or the Worker's hourly one) finishes it.
  for (const [i, key] of plan.deletes.entries()) {
    await paced();
    await store.delete(key);
    if ((i + 1) % 500 === 0) log(`deleted ${i + 1} of ${plan.deletes.length} files`);
  }
  log(`deleted ${plan.deletes.length} files, ${GB(plan.deleteBytes)}`);
  return plan;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const store = cloudflareStore(process.env);
  try {
    await prune(store, { apply: args.includes("--apply"), list: args.includes("--list") });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
