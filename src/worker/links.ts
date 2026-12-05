import { readValue, sign, signValue } from "./signing";

/**
 * The key in a choir's join link, `/?user=<choir>&passphrase=<key>`. It is
 * derived from the session secret and the link's generation instead of stored,
 * so /admin can show the current link at any time while D1 keeps only its
 * PBKDF2 hash. A new generation is a new key, and the old link stops working.
 */
export async function linkKey(secret: string, choir: string, generation: number): Promise<string> {
  return (await sign(secret, `choir-link:${choir}:${generation}`)).slice(0, 24);
}

export function joinUrl(origin: string, choir: string, key: string): string {
  return `${origin}/?${new URLSearchParams({ user: choir, passphrase: key })}`;
}

/**
 * A copy of one choir's link access that the browser keeps in its own storage
 * (#153), so access the session cookie lost can come back without the link:
 * `/api/me` hands one out for each choir the session holds by link, and
 * `/auth/restore` takes them back. It is only as good as the link itself: a new
 * link generation ends it, as it ends the cookie's.
 */
export interface LinkKeep {
  keep: "link";
  choir: string;
  generation: number;
  /** The browser's sign-out time when it was handed out: a later sign-out ends it (#153). */
  since: number;
  /** Unix seconds; every visit hands out a fresh one. */
  exp: number;
}

export async function linkKeep(secret: string, choir: string, generation: number, since: number,
  exp: number): Promise<string> {
  return signValue(secret, { keep: "link", choir, generation, since, exp } satisfies LinkKeep);
}

export async function readLinkKeep(secret: string, token: unknown, now: number): Promise<LinkKeep | null> {
  if (typeof token !== "string" || token.length > 400) return null;
  const v = (await readValue(secret, token)) as Partial<LinkKeep> | null;
  if (!v || typeof v !== "object" || v.keep !== "link" || typeof v.choir !== "string"
    || typeof v.generation !== "number" || typeof v.since !== "number" || typeof v.exp !== "number"
    || v.exp <= now) return null;
  return { keep: "link", choir: v.choir, generation: v.generation, since: v.since, exp: v.exp };
}
