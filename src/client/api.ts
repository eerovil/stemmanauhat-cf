import { lang, words } from "./i18n";
import type { Voice } from "./player/part";
import { track } from "./track";
import { ZOOMS } from "./player/pinch";

export interface Choir {
  id: string;
  name: string;
  public: boolean;
  /** The test list (#73): admins only, songs move from it to a choir. */
  staging: boolean;
}

export interface Me {
  email: string | null;
  linked: string[];
  /** An agent's read-only login link session (#79). */
  agent: boolean;
  admin: boolean;
  choirs: Choir[];
  /** Choirs this browser is in only by link, which a Google sign-in would join. */
  joinable: string[];
  /** The device's own copy of each choir link this browser holds (#153), by choir. */
  keep?: Record<string, string>;
}

export interface Part {
  name: string;
  /**
   * The part's MP3 under the song's base. Rows from before #36 list piano renders here;
   * only a part marked `sung` is singing, which Säädöt offers as "Laulu".
   */
  file?: string;
  sung?: boolean;
  /** The AI voice that sings a sung part; REMY when not named. */
  voice?: string;
  /**
   * Where the part is drawn when it shares a staff (musescore-choir-plugins#420): the
   * MusicXML part (0-based) and its notes' voice numbers there. Absent: a staff of its own.
   */
  staff?: number;
  voices?: number[];
}

/** Who each AI voice is credited to, as its terms ask (REMY's and LYSE's tos.txt). */
export const VOICE_CREDITS: Record<string, string> = {
  REMY: "UTAU French Resources (Hisa!)",
  LYSE: "UTAU French Resources (valshamr)",
};

/**
 * The credit line shown while a song's sung parts play: every voice that sings them, in the
 * parts' order, each with its makers. A mixed choir's parts name two (#102).
 */
export function sungCredit(parts: Part[]): string {
  const voices = new Set(parts.length ? parts.map((p) => p.voice ?? "REMY") : ["REMY"]);
  const credited = [...voices].map((voice) => {
    const by = VOICE_CREDITS[voice];
    return `${voice}${by ? `, ${by}` : ""}`;
  });
  return `${words().sungBy} ${credited.join("; ")}`;
}

export interface SongSummary {
  slug: string;
  title: string;
  parts: Part[];
  duration: number;
  published_at: string;
  /** From the score; null or missing when it does not say. */
  composer?: string | null;
  lyricist?: string | null;
  arranger?: string | null;
  /** Whether it has a concert recording on this list for the version live now. */
  recorded?: boolean;
}

/** Whether every part has a sung MP3 marked `sung` (rows from before #36 list piano MP3s). */
export function hasSungParts(parts: Part[]): boolean {
  return parts.length > 0 && parts.every((p) => p.sung === true && (p.file ?? "").endsWith(".mp3"));
}

type Credited = Pick<SongSummary, "composer" | "lyricist" | "arranger">;

/** "säv. X · san. Y · sov. Z", leaving out what is not known; "" when nothing is. The player's line. */
export function credits(song: Credited): string {
  const w = words();
  return joinCredits([[w.composerAbbr, song.composer], [w.lyricistAbbr, song.lyricist], [w.arrangerAbbr, song.arranger]]);
}

/** The song lists' shorter line: "säv. X · sov. Y", never the lyricist (Eero, PR #33 review). */
export function listCredits(song: Credited): string {
  const w = words();
  return joinCredits([[w.composerAbbr, song.composer], [w.arrangerAbbr, song.arranger]]);
}

function joinCredits(pairs: [string, string | null | undefined][]): string {
  return pairs
    .filter(([, name]) => typeof name === "string" && name.trim())
    .map(([label, name]) => `${label} ${name!.trim()}`)
    .join(" · ");
}

/** A choir's named song list in its own order, such as a concert's program. */
export interface Setlist {
  id: number;
  name: string;
  /** Song slugs, in order. */
  songs: string[];
}

/** A singer's open request for a new practice track (#38), as every singer sees it. */
export interface SongRequest {
  id: number;
  /** Null when only a PDF was sent. */
  title: string | null;
  credits: string | null;
  note: string | null;
  pdf: boolean;
  created_at: string;
}

/** What a singer can say is wrong with a published song (#41), in the order the form shows them. */
export const FLAG_PROBLEMS = {
  notes: "Väärä nuotti",
  part: "Väärä stemma",
  lyrics: "Sanat",
  timing: "Rytmi / ajoitus",
  sound: "Ääni",
  other: "Muu",
} as const;
export type FlagProblem = keyof typeof FLAG_PROBLEMS;

/** The problems' labels in the language shown now (FLAG_PROBLEMS is the Finnish). */
export const flagProblems = (): Record<FlagProblem, string> => words().flagProblems;

/** "Väärä nuotti, Sanat": the problems ticked, as the singer saw them. */
export function problemLabels(problems: string[]): string {
  const labels = flagProblems();
  return problems.map((p) => labels[p as FlagProblem] ?? p).join(", ");
}

/** An open flag on a song (#41), as every singer sees it: without who sent it. */
export interface SongFlag {
  id: number;
  bar: number | null;
  problems: string[];
  note: string | null;
  created_at: string;
}

export interface Song extends SongSummary {
  choir: string;
  base: string;
  flags: SongFlag[];
  /** The voice tree (#107), for carrying a singer's part between differently named parts. */
  voices?: Voice[];
  /** The published version, the last folder of `base`. */
  version?: string;
  /** Saved bar widths for the one-line view, by which parts are drawn ("1101"): #137. */
  layouts?: Record<string, number[]>;
  /** This list's concert recordings lined up with this version (eeron-omat-taskit#344). */
  recordings?: Recording[];
}

/** A concert recording of the song: another sound, with its own timing (eeron-omat-taskit#344). */
export interface Recording {
  id: string;
  name: string;
  recordedOn: string | null;
  duration: number;
  /** Its files: audio.mp3 and timing.json (recording seconds). */
  base: string;
}

/** A refusal the page should show rather than an error: 401, 403 or 404. */
export class Refused extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

export async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: "same-origin", headers: { "X-Lang": lang.value } });
  if (response.status === 401 || response.status === 403 || response.status === 404) {
    throw new Refused(response.status);
  }
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Lang": lang.value },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}

/**
 * A multipart POST (a form with a file). The custom header is the CSRF guard:
 * a cross-site HTML form cannot set it.
 */
export async function postForm<T>(url: string, form: FormData): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "X-Stemmanauhat": "1", "X-Lang": lang.value },
    body: form,
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  // A 413 from the proxy in front of the Worker has no message of ours (#77).
  if (response.status === 413 && !data.error) throw new Error(words().pdfTooBig);
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}

/** The most the audio delay setting goes to, in milliseconds (#208). */
export const MAX_AUDIO_DELAY = 500;

/** Per choir, in this browser: the part you sing and the song you played last. */
export const remembered = {
  part: (choir: string) => localStorage.getItem(`stemmanauhat:${choir}:part`),
  setPart: (choir: string, part: string) => localStorage.setItem(`stemmanauhat:${choir}:part`, part),
  last: (choir: string) => localStorage.getItem(`stemmanauhat:${choir}:last`),
  setLast: (choir: string, slug: string) => localStorage.setItem(`stemmanauhat:${choir}:last`, slug),
  /** The score's zoom on this device, for every song. */
  zoom: () => {
    const value = Number(localStorage.getItem("stemmanauhat:zoom"));
    return value >= ZOOMS[0]! && value <= ZOOMS[ZOOMS.length - 1]! ? value : 1;
  },
  setZoom: (zoom: number) => localStorage.setItem("stemmanauhat:zoom", String(zoom)),
  /**
   * How late this device's sound is heard (ms, #208): Bluetooth headphones play it a steady
   * amount late, and the score then shows that much earlier music. For every song.
   */
  audioDelay: () => {
    const value = Number(localStorage.getItem("stemmanauhat:audio-delay"));
    return Number.isFinite(value) && value >= 0 && value <= MAX_AUDIO_DELAY ? Math.round(value / 10) * 10 : 0;
  },
  setAudioDelay: (ms: number) => localStorage.setItem("stemmanauhat:audio-delay", String(ms)),
  /** How the song lists are sorted on this device: popular lately (the default, #89), by name or newest first. */
  order: (): SongOrder => {
    const value = localStorage.getItem("stemmanauhat:order");
    return value === "name" || value === "date" ? value : "popular";
  },
  setOrder: (order: SongOrder) => localStorage.setItem("stemmanauhat:order", order),
  /** The setlist picked for this choir's list, or null for every song. */
  setlist: (choir: string) => {
    const value = Number(localStorage.getItem(`stemmanauhat:${choir}:setlist`));
    return Number.isInteger(value) && value > 0 ? value : null;
  },
  setSetlist: (choir: string, id: number | null) => {
    if (id === null) localStorage.removeItem(`stemmanauhat:${choir}:setlist`);
    else localStorage.setItem(`stemmanauhat:${choir}:setlist`, String(id));
  },
  /** The setlists opened last for this choir on this device, newest first (#202). */
  recentSetlists: (choir: string): number[] => {
    try {
      const value = JSON.parse(localStorage.getItem(`stemmanauhat:${choir}:recent-setlists`) ?? "[]") as unknown;
      return Array.isArray(value) ? value.filter((id): id is number => Number.isInteger(id)) : [];
    } catch {
      return [];
    }
  },
  addRecentSetlist: (choir: string, id: number) => {
    const ids = [id, ...remembered.recentSetlists(choir).filter((other) => other !== id)];
    // A few more than are shown, as a setlist may be deleted.
    localStorage.setItem(`stemmanauhat:${choir}:recent-setlists`, JSON.stringify(ids.slice(0, 6)));
  },
};

/** The song lists kept for this tab (SongList.vue, #43). */
export const songListKey = (choir: string) => `stemmanauhat:list:${choir}`;

/** Forgets every kept song list, so a signed-out tab never draws one. */
export function forgetSongLists() {
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith("stemmanauhat:list:")) sessionStorage.removeItem(key);
  }
}

export type SongOrder = "popular" | "name" | "date";

export type MixMode = "focus" | "equal" | "minus" | "solo";

/** What this browser remembers about one song: the singer's part there. */
export interface SongMemory {
  part?: string;
  /** The tempo this song was left at before tempo carried between songs (eerovil/stemmanauhat-cf#24). */
  rate?: number;
  /** Säädöt › Lisäasetukset: each sung part's own volume by part name, 1 as it is (eerovil/stemmanauhat-cf#117). */
  volumes?: Record<string, number>;
  /** Säädöt › Kertaus: the section last looped, as play-throughs of bars (player/loop.ts, eerovil/stemmanauhat-cf#147). */
  loop?: { from: number; to: number };
  /** The concert recording chosen for this song, by id (eeron-omat-taskit#344). */
  concert?: string;
  /** The loop last used on each recording, by id: a recording counts its verses as bars of its own. */
  loops?: Record<string, { from: number; to: number }>;
}

export function songMemory(choir: string, slug: string): SongMemory {
  try {
    const value = JSON.parse(localStorage.getItem(`stemmanauhat:song:${choir}/${slug}`) ?? "{}");
    return typeof value === "object" && value ? value : {};
  } catch {
    return {};
  }
}

export function rememberSong(choir: string, slug: string, change: Partial<SongMemory>): void {
  const key = `stemmanauhat:song:${choir}/${slug}`;
  localStorage.setItem(key, JSON.stringify({ ...songMemory(choir, slug), ...change }));
}

/** Settings that follow the singer from song to song (on this device). */
export interface CarriedSettings {
  mode?: MixMode;
  others?: number;
  staves?: "all" | "own";
  /** The tempo, 0.5–1.5 of the written one. */
  rate?: number;
  /** "sung": play a song's sung parts when it has them; the piano otherwise (the default). */
  sound?: "piano" | "sung";
  /**
   * Ääni › Konsertti (eeron-omat-taskit#350): the concert last chosen, by its recording id, which is
   * the same on every song recorded there. A song with a recording opens on one; a song without
   * plays `sound`. null once Piano or Laulu is chosen; absent on a browser that never chose since.
   */
  concert?: string | null;
  /** Säädöt › Lisäasetukset (#117): dB the sung parts sing louder an octave lower, 0–12. */
  lowLouder?: number;
  /** The key that sings as recorded: middle C (60), the song's mean or the moment's. */
  middle?: 60 | "song" | "moment";
}

/** A tempo the player accepts: 0.5–1.5 of the written one. */
export function validRate(value: unknown): number | undefined {
  return typeof value === "number" && value >= 0.5 && value <= 1.5 ? value : undefined;
}

export function carriedSettings(): CarriedSettings {
  try {
    const value = JSON.parse(localStorage.getItem("stemmanauhat:settings") ?? "{}");
    return typeof value === "object" && value ? value : {};
  } catch {
    return {};
  }
}

export function carrySettings(change: CarriedSettings): void {
  localStorage.setItem("stemmanauhat:settings", JSON.stringify({ ...carriedSettings(), ...change }));
}

/**
 * Link access kept in the device's own storage as well as in the session
 * cookie (#153): a browser that lost the cookie but kept its storage gets back
 * into the choirs it came into by link, without the link.
 */
const KEEP_KEY = "stemmanauhat:link-keep";

function keptLinks(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(KEEP_KEY) ?? "{}") as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, t]) => typeof t === "string")) as Record<string, string>;
  } catch {
    return {};
  }
}

function saveKept(kept: Record<string, string>): void {
  try {
    if (Object.keys(kept).length) localStorage.setItem(KEEP_KEY, JSON.stringify(kept));
    else localStorage.removeItem(KEEP_KEY);
  } catch { /* no storage: only the cookie keeps the link */ }
}

/** When this browser last signed out (ms), so a request started before it writes nothing back. */
const SIGNED_OUT_KEY = "stemmanauhat:signed-out";

/** Signing out forgets the kept links too, or the next page would bring them back. */
export function forgetKeptLinks(): void {
  saveKept({});
  try { localStorage.setItem(SIGNED_OUT_KEY, String(Date.now())); } catch { /* no storage: nothing was kept */ }
}

/** The Worker's sign-out time this page last tidied up after (`stemmanauhat_out_at`, #153). */
const OUT_SEEN_KEY = "stemmanauhat:out-seen";

/** Whether the Worker signed this browser out since the page last looked; marks it seen. */
export function signedOutElsewhere(): boolean {
  const at = Number(/(?:^|;\s*)stemmanauhat_out_at=(\d+)/.exec(document.cookie)?.[1] ?? 0);
  try {
    if (!at || at <= Number(localStorage.getItem(OUT_SEEN_KEY) ?? 0)) return false;
    localStorage.setItem(OUT_SEEN_KEY, String(at));
  } catch { return false; }
  return true;
}

/** Whether any tab signed out since `started`: then an answer still in flight is stale. */
function signedOutSince(started: number): boolean {
  try { return Number(localStorage.getItem(SIGNED_OUT_KEY) ?? 0) >= started; } catch { return false; }
}

/** Keeps fresh copies from `/api/me`, unless a sign-out came while it was asked. */
function keepFresh(me: Me, started: number): void {
  if (!me.keep || me.agent || signedOutSince(started)) return;
  const kept = keptLinks();
  // A late answer never replaces a newer copy another tab saved meanwhile (a new link, a later visit).
  for (const [choir, token] of Object.entries(me.keep)) if (!kept[choir] || newer(token, kept[choir])) kept[choir] = token;
  saveKept(kept);
}

/**
 * Whether copy `a` is newer than `b`: a later link generation, then a later expiry (the copy made
 * later), and only for copies made in the same second the later sign-out time. A sign-out time
 * from a cookie the browser has since lost never outranks a later copy (#153).
 */
function newer(a: string, b: string): boolean {
  const [x, y] = [copyOrder(a), copyOrder(b)];
  if (!y) return true;
  if (!x) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}

/** The signed copy's own generation, expiry and sign-out time (the Worker checks the signature). */
function copyOrder(token: string): number[] | null {
  try {
    const payload = token.slice(0, token.indexOf(".")).replace(/-/g, "+").replace(/_/g, "/");
    const v = JSON.parse(atob(payload)) as { generation?: unknown; since?: unknown; exp?: unknown };
    const order = [v.generation, v.exp, v.since];
    return order.every((n) => typeof n === "number") ? order as number[] : null;
  } catch {
    return null;
  }
}

/** The choirs whose link the session holds and which still count: the Worker hands out a copy only for those. */
const heldLinks = (me: Me): string[] => Object.keys(me.keep ?? {});

/**
 * Hands the kept links the cookie no longer holds back to the Worker; returns
 * the choirs that came back. A copy the Worker refuses (a new link since, a
 * choir gone) is forgotten, so it is not sent again on every page.
 */
export async function restoreKeptLinks(linked: string[]): Promise<string[]> {
  const started = Date.now();
  const kept = keptLinks();
  // As many as the Worker reads in one go (KEEP_MAX in src/worker/index.ts); the rest wait for the next page.
  const missing = Object.keys(kept).filter((choir) => !linked.includes(choir)).slice(0, 20);
  if (!missing.length) return [];
  let answer: { restored: string[]; refused: number[] };
  try {
    answer = await postJson<{ restored: string[]; refused: number[] }>("/auth/restore",
      { keep: missing.map((choir) => kept[choir]) });
  } catch {
    return []; // Offline or refused: try again on the next page.
  }
  // Another tab signed out while this was on its way: keep nothing. The Worker refuses what this
  // restore set, as it was made before the sign-out (#153).
  if (signedOutSince(started)) return [];
  const now = keptLinks();
  for (const i of answer.refused ?? []) {
    const choir = missing[i];
    // Only the copy that was sent: another tab may have saved a newer link's copy meanwhile.
    if (choir && now[choir] === kept[choir]) delete now[choir];
  }
  saveKept(now);
  return answer.restored ?? [];
}

/**
 * `/api/me`, keeping this browser's link access in its storage and bringing
 * back any the cookie lost; `restored` names the choirs that came back. A
 * choir counts as back only once `/api/me` shows it, so a browser that refuses
 * the cookie never loops reloading the page.
 */
export async function loadMe(): Promise<{ me: Me; restored: string[] }> {
  const started = Date.now();
  let me = await getJson<Me>("/api/me");
  if (me.agent) return { me: { ...me, keep: undefined }, restored: [] };
  keepFresh(me, started);
  // An old link the cookie still holds is not access: a newer kept copy is sent for it.
  let restored = await restoreKeptLinks(heldLinks(me));
  if (restored.length) {
    me = await getJson<Me>("/api/me");
    keepFresh(me, started);
    restored = restored.filter((choir) => heldLinks(me).includes(choir));
    for (const choir of restored) track("link_restored", { choir });
  }
  // The copies are as good as the link: nothing else gets them, not even a page's song-list cache.
  const { keep: _copies, ...shown } = me;
  return { me: shown, restored };
}

/** Only a path on this site, as the Worker's safeNext: never `//other.site` or a `\` trick. */
export function safeNextPath(next: string): string {
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\") || /[\u0000-\u001f\u007f]/.test(next)) return "/";
  return next;
}
