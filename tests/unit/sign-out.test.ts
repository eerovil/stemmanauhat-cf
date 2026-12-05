import { describe, expect, it } from "vitest";
import type { Env } from "../../src/worker/env";
import worker from "../../src/worker/index";
import { readSession, restoredCookie, sessionCookie } from "../../src/worker/session";
import { signValue } from "../../src/worker/signing";

// The browser's sign-out time decides which credentials still count (#153): only the
// sign-out writes it, and everything made before it ends, even one that lands after it.

const SECRET = "test-session-secret-not-real";
const NOW = 1_800_000_000;
const T = 1_790_000_000_000; // a sign-out time, in ms

const pair = (cookie: string) => cookie.split(";")[0]!;
const request = (...cookies: string[]) => new Request("https://x.example/", { headers: { Cookie: cookies.join("; ") } });
const signedOut = (at = T) => `stemmanauhat_out_at=${at}`;

function call(path: string, init: RequestInit = {}) {
  return worker.fetch(new Request(`https://stemmanauhat.example${path}`, { redirect: "manual", ...init }),
    { SESSION_SECRET: SECRET, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" } as Env);
}

describe("sign-out time (#153)", () => {
  it("ends a session made before the sign-out, even one from before sign-out times", async () => {
    const before = pair(await sessionCookie(SECRET, { email: "a@example.com", since: 0 }, NOW));
    const legacy = `stemmanauhat_session=${await signValue(SECRET, { email: "a@example.com", exp: NOW + 60 })}`;
    expect((await readSession(request(before), SECRET, NOW))?.email).toBe("a@example.com");
    expect((await readSession(request(legacy), SECRET, NOW))?.email).toBe("a@example.com");
    expect(await readSession(request(before, signedOut()), SECRET, NOW)).toBeNull();
    expect(await readSession(request(legacy, signedOut()), SECRET, NOW)).toBeNull();
    const after = pair(await sessionCookie(SECRET, { email: "a@example.com", since: T }, NOW));
    expect((await readSession(request(after, signedOut()), SECRET, NOW))?.email).toBe("a@example.com");
  });

  it("ends a restore made before the sign-out, so a late one lets nobody back in", async () => {
    const late = pair((await restoredCookie(SECRET, "jm", 1, 0, NOW))!);
    expect((await readSession(request(late), SECRET, NOW))?.links).toEqual({ jm: 1 });
    expect(await readSession(request(late, signedOut()), SECRET, NOW)).toBeNull();
  });

  it("adds restores of different choirs together, and never lowers a link's generation", async () => {
    const jm = pair((await restoredCookie(SECRET, "jm", 2, T, NOW))!);
    const joy = pair((await restoredCookie(SECRET, "joy-alumnit", 5, T, NOW))!);
    const google = pair(await sessionCookie(SECRET, { email: "a@example.com", links: { jm: 3 }, since: T }, NOW));
    const session = await readSession(request(google, jm, joy, signedOut()), SECRET, NOW);
    expect(session?.email).toBe("a@example.com");
    expect(session?.links).toEqual({ jm: 3, "joy-alumnit": 5 });
  });

  it("refuses a restore cookie for another choir than its name or a forged one", async () => {
    const jm = (await restoredCookie(SECRET, "jm", 2, 0, NOW))!.split(";")[0]!.split("=")[1]!;
    expect(await readSession(request(`stemmanauhat_link_naiskuoro=${jm}`), SECRET, NOW)).toBeNull();
    expect(await readSession(request(`stemmanauhat_link_jm=${jm.slice(0, -2)}xx`), SECRET, NOW)).toBeNull();
    expect(await restoredCookie(SECRET, "Bad Name", 1, 0, NOW)).toBeNull();
  });

  it("keeps an agent's session to the choirs its link named", async () => {
    const agent = pair(await sessionCookie(SECRET, { agent: ["jm"], since: 0 }, NOW));
    const restored = pair((await restoredCookie(SECRET, "naiskuoro", 1, 0, NOW))!);
    const session = await readSession(request(agent, restored), SECRET, NOW);
    expect(session?.agent).toEqual(["jm"]);
    expect(session?.links).toBeUndefined();
  });

  it("signing out writes a later time and clears the restores and a Google sign-in on its way", async () => {
    const restored = pair((await restoredCookie(SECRET, "jm", 1, 0, NOW))!);
    const future = Date.now() + 3_600_000; // a time from a clock ahead: the next one is still later
    const response = await call("/auth/logout", { method: "POST", headers: { Cookie: `${restored}; ${signedOut(future)}` } });
    expect(response.status).toBe(302);
    const cookies = response.headers.getSetCookie();
    expect(cookies).toContainEqual(expect.stringMatching(/^stemmanauhat_session=;.*Max-Age=0/));
    expect(cookies).toContainEqual(expect.stringMatching(/^stemmanauhat_link_jm=;.*Max-Age=0/));
    expect(cookies).toContainEqual(expect.stringMatching(/^stemmanauhat_oauth=;.*Max-Age=0/));
    const at = Number(/^stemmanauhat_out_at=(\d+);/.exec(cookies.find((c) => c.startsWith("stemmanauhat_out_at="))!)![1]);
    expect(at).toBe(future + 1);
  });

  it("ends a Google sign-in started before the sign-out, before it reaches Google or the members", async () => {
    const pending = await signValue(SECRET, { state: "s", nonce: "n", next: "/", since: 0, exp: NOW * 2 });
    const response = await call("/auth/callback?state=s&code=c",
      { headers: { Cookie: `stemmanauhat_oauth=${pending}; ${signedOut()}` } });
    expect(response.headers.get("Location")).toBe("/signin?next=%2F&error=failed");
  });
});
