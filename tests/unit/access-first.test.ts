import { describe, expect, it, vi } from "vitest";
import worker from "../../src/worker/index";
import type { Env } from "../../src/worker/env";

// A refused or unknown request reads only the access facts, never a song or the usage events
// (#187): the song list and the song check access first, then run their other queries together.

/** A database that records each query and answers the access-facts query with `choir`. */
function fakeDb(choir: { public: number; staging: number } | null) {
  const asked: string[] = [];
  const statement = (sql: string) => ({
    bind: () => statement(sql),
    first: async () => (sql.includes("FROM choirs c WHERE c.id") && choir
      ? { ...choir, gen: null, member: 0, admin: 0 } : null),
    all: async () => ({ results: [] }),
  });
  const db = { prepare: (sql: string) => { asked.push(sql); return statement(sql); } };
  return { db: db as unknown as D1Database, asked };
}

const env = (db: D1Database) => ({ DB: db, SESSION_SECRET: "test-secret" }) as unknown as Env;

describe("access first", () => {
  for (const url of ["/api/songs?choir=jm", "/api/songs/jm/kokeilu"]) {
    it(`${url}: a signed-out visitor to a private choir reads nothing past the access check`, async () => {
      const { db, asked } = fakeDb({ public: 0, staging: 0 });
      const response = await worker.fetch(new Request(`https://example.com${url}`), env(db));
      expect(response.status).toBe(401);
      expect(asked).toHaveLength(1);
      expect(asked[0]).toContain("FROM choirs c WHERE c.id");
    });
    it(`${url}: an unknown choir reads nothing past the access check`, async () => {
      const { db, asked } = fakeDb(null);
      const response = await worker.fetch(new Request(`https://example.com${url}`), env(db));
      expect(response.status).toBe(404);
      expect(asked).toHaveLength(1);
    });
  }
  // Every query after the access check is held until all of them have started: awaited one by
  // one, only the first would ever start and the wait below would time out.
  for (const [url, rest] of [["/api/songs?choir=public", 6], ["/api/songs/public/kokeilu", 5]] as const) {
    it(`${url}: the queries after the access check all start before any answers`, async () => {
      const { db, asked } = fakeDb({ public: 1, staging: 0 });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      let started = 0;
      const held = {
        prepare: (sql: string) => {
          const inner = db.prepare(sql);
          if (sql.includes("FROM choirs c WHERE c.id")) return inner;
          const wrap = (s: D1PreparedStatement): D1PreparedStatement => ({
            bind: (...args: unknown[]) => wrap(s.bind(...args)),
            first: async () => { started++; await gate; return s.first(); },
            all: async () => { started++; await gate; return s.all(); },
          }) as unknown as D1PreparedStatement;
          return wrap(inner);
        },
      } as unknown as D1Database;
      const response = worker.fetch(new Request(`https://example.com${url}`), env(held));
      await vi.waitFor(() => expect(started).toBe(rest), { timeout: 1000 });
      release();
      expect((await response).status).not.toBe(401);
      expect(asked).toHaveLength(rest + 1);
    });
  }
});
