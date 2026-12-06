import { describe, expect, it } from "vitest";
import { listedRecordings, servable, type RecordingRow } from "../../src/worker/recordings";

const LIVE = "songs/jm/x/20261009T120000Z/";
const row = (over: Partial<RecordingRow> = {}): RecordingRow => ({
  id: "kevat-2026", name: "Kevät 2026", recorded_on: "2026-05-16", song_prefix: LIVE,
  prefix: "recordings/jm/x/kevat-2026/abc123/", content: "abc123", duration: 90,
  published_at: "2026-06-01T10:00:00.000Z", ...over,
});

describe("listedRecordings", () => {
  it("lists only recordings lined up with the version live now, newest first, with their content in the address", () => {
    const rows = [
      row(),
      row({ id: "joulu-2025", name: "Joulu 2025", recorded_on: "2025-12-10", prefix: "recordings/jm/x/joulu-2025/d4/", content: "d4" }),
      row({ id: "vanha", song_prefix: "songs/jm/x/20250101T000000Z/" }),
    ];
    expect(listedRecordings(rows, "jm", "x", LIVE)).toEqual([
      { id: "kevat-2026", name: "Kevät 2026", recordedOn: "2026-05-16", duration: 90, base: "/recordings/jm/x/kevat-2026/abc123/" },
      { id: "joulu-2025", name: "Joulu 2025", recordedOn: "2025-12-10", duration: 90, base: "/recordings/jm/x/joulu-2025/d4/" },
    ]);
  });
  it("puts undated recordings newest published first, between dated ones by that time", () => {
    const rows = [
      row({ id: "a", recorded_on: null, published_at: "2026-06-01T10:00:00.000Z" }),
      row({ id: "b", recorded_on: null, published_at: "2027-06-01T10:00:00.000Z" }),
      row({ id: "c", recorded_on: "2026-12-10" }),
      row({ id: "d", recorded_on: "2025-12-10" }),
    ];
    expect(listedRecordings(rows, "jm", "x", LIVE).map((r) => r.id)).toEqual(["b", "c", "a", "d"]);
  });
  it("leaves out a row whose prefix is not its content's folder", () => {
    expect(listedRecordings([row({ content: "other" })], "jm", "x", LIVE)).toEqual([]);
  });
});

describe("servable", () => {
  it("serves a recording's two files for its content and the live version", () => {
    for (const file of ["audio.mp3", "timing.json"]) expect(servable(row(), LIVE, "abc123", file)).toBe(true);
  });
  it("refuses another file, another content, an old line-up, a missing row or song", () => {
    expect(servable(row(), LIVE, "abc123", "score.musicxml")).toBe(false);
    expect(servable(row(), LIVE, "abc123", "piano.mid")).toBe(false);
    expect(servable(row(), LIVE, "abc124", "audio.mp3")).toBe(false);
    expect(servable(row(), "songs/jm/x/20270101T000000Z/", "abc123", "audio.mp3")).toBe(false);
    expect(servable(null, LIVE, "abc123", "audio.mp3")).toBe(false);
    expect(servable(row(), null, "abc123", "audio.mp3")).toBe(false);
  });
});
