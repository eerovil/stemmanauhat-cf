import { describe, expect, it } from "vitest";
import { linkKeep, readLinkKeep } from "../../src/worker/links";
import { signValue } from "../../src/worker/signing";

const SECRET = "test-secret";

describe("link access kept on the device (#153)", () => {
  it("reads back a copy it signed", async () => {
    const token = await linkKeep(SECRET, "jm", 3, 1234, 2000);
    expect(await readLinkKeep(SECRET, token, 1000)).toEqual({ keep: "link", choir: "jm", generation: 3, since: 1234, exp: 2000 });
  });

  it("refuses an expired copy, another secret's, and a session cookie's value", async () => {
    const token = await linkKeep(SECRET, "jm", 3, 0, 2000);
    expect(await readLinkKeep(SECRET, token, 2000)).toBeNull();
    // One from before sign-out times were written into copies.
    expect(await readLinkKeep(SECRET, await signValue(SECRET, { keep: "link", choir: "jm", generation: 3, exp: 2000 }), 1000)).toBeNull();
    expect(await readLinkKeep("other", token, 1000)).toBeNull();
    const session = await signValue(SECRET, { links: { jm: 3 }, exp: 2000 });
    expect(await readLinkKeep(SECRET, session, 1000)).toBeNull();
    expect(await readLinkKeep(SECRET, 42, 1000)).toBeNull();
    expect(await readLinkKeep(SECRET, "x".repeat(401), 1000)).toBeNull();
  });
});
