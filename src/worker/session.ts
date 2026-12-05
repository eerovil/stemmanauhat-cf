import { cookieValue, readValue, signValue } from "./signing";

/**
 * The session is one signed cookie; there is no session table. It holds the
 * Google email (if signed in with Google) and the choirs this browser came into
 * by passphrase link, each with the link generation it was valid for.
 */
export interface Session {
  email?: string;
  links?: Record<string, number>;
  /** An agent's read-only session from a login link (#79): the choirs it may open. */
  agent?: string[];
  /** Which AGENT_LOGIN_SECRET started it (agentKeyMark): a new key ends it. */
  agentKey?: string;
  /**
   * The browser's sign-out time (`stemmanauhat_out_at`) when the request that
   * made it was sent (#153); none on cookies from before it, which count as 0.
   */
  since?: number;
  /** Unix seconds. */
  exp: number;
}

const COOKIE = "stemmanauhat_session";
export const SESSION_SECONDS = 180 * 24 * 60 * 60;

/**
 * The time of this browser's latest sign-out (Unix ms), 0 if none (#153). Only
 * the sign-out response writes it, so no slower response can lower it, and
 * every credential the Worker hands out counts only under the value its
 * request carried: a sign-out ends everything made before it, even one that
 * arrives after it.
 */
export const OUT_AT_COOKIE = "stemmanauhat_out_at";
export const OUT_AT_SECONDS = 400 * 24 * 60 * 60;

export function outAt(request: Request): number {
  const value = Number(cookieValue(request.headers.get("Cookie"), OUT_AT_COOKIE));
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** One cookie per choir a restore brought back (#153), so restores in two tabs never overwrite each other. */
const RESTORED_PREFIX = "stemmanauhat_link_";
const CHOIR_NAME = /^[a-z0-9-]{1,40}$/;

export async function readSession(request: Request, secret: string, now: number): Promise<Session | null> {
  const out = outAt(request);
  const value = await readValue(secret, cookieValue(request.headers.get("Cookie"), COOKIE));
  let session = isSession(value) && value.exp > now && (value.since ?? 0) === out ? value : null;
  // An agent's session is only the choirs its login link named (#79).
  if (session?.agent) return session;
  for (const [choir, token] of restoredCookies(request)) {
    const v = await readValue(secret, token) as { choir?: unknown; generation?: unknown; since?: unknown; exp?: unknown } | null;
    if (!v || v.choir !== choir || typeof v.generation !== "number" || v.since !== out
      || typeof v.exp !== "number" || v.exp <= now) continue;
    session ??= { since: out, exp: v.exp };
    const held = session.links?.[choir];
    if (held === undefined || held < v.generation) session = { ...session, links: { ...session.links, [choir]: v.generation } };
  }
  return session;
}

function restoredCookies(request: Request): [string, string][] {
  const out: [string, string][] = [];
  for (const pair of (request.headers.get("Cookie") ?? "").split(";")) {
    const separator = pair.indexOf("=");
    const name = pair.slice(0, separator).trim();
    if (separator === -1 || !name.startsWith(RESTORED_PREFIX)) continue;
    const choir = name.slice(RESTORED_PREFIX.length);
    if (CHOIR_NAME.test(choir)) out.push([choir, pair.slice(separator + 1).trim()]);
  }
  return out;
}

export async function restoredCookie(secret: string, choir: string, generation: number, since: number,
  now: number): Promise<string | null> {
  if (!CHOIR_NAME.test(choir)) return null;
  const value = await signValue(secret, { choir, generation, since, exp: now + SESSION_SECONDS });
  return `${RESTORED_PREFIX}${choir}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_SECONDS}`;
}

/** Clears every restore cookie the request carries. */
export function clearRestoredCookies(request: Request): string[] {
  return restoredCookies(request).map(([choir]) => `${RESTORED_PREFIX}${choir}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
}

/** The sign-out time cookie: later than any before it, and readable by the page so it can tidy its storage. */
export function outAtCookie(request: Request): string {
  const at = Math.max(Date.now(), outAt(request) + 1);
  return `${OUT_AT_COOKIE}=${at}; Path=/; Secure; SameSite=Lax; Max-Age=${OUT_AT_SECONDS}`;
}

function isSession(value: unknown): value is Session {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.exp !== "number") return false;
  if (v.email !== undefined && typeof v.email !== "string") return false;
  if (v.links !== undefined) {
    if (typeof v.links !== "object" || v.links === null) return false;
    if (!Object.values(v.links).every((g) => typeof g === "number")) return false;
  }
  if (v.agent !== undefined) {
    if (!Array.isArray(v.agent) || !v.agent.every((c) => typeof c === "string")) return false;
  }
  if (v.agentKey !== undefined && typeof v.agentKey !== "string") return false;
  if (v.since !== undefined && typeof v.since !== "number") return false;
  return true;
}

export async function sessionCookie(secret: string, session: Omit<Session, "exp"> & { since: number }, now: number,
  seconds = SESSION_SECONDS): Promise<string> {
  const value = await signValue(secret, { ...session, exp: now + seconds });
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;
}

export function clearSessionCookie(): string {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
