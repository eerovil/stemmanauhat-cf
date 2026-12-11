import { describe, expect, it } from "vitest";
import { byYear, findSetlists, setlistYear } from "../../src/client/setlists";

const lists = (...names: string[]) => names.map((name, id) => ({ id, name, songs: [] }));

describe("setlists by year", () => {
  it("reads the year from the name, not other numbers", () => {
    expect(setlistYear("Joulukonsertti 2025")).toBe("2025");
    expect(setlistYear("105-vuotisjuhlakonsertti 2016")).toBe("2016");
    expect(setlistYear("Kausi 2025–2026")).toBe("2026");
    expect(setlistYear("Joulukonsertti2025")).toBe("2025");
    expect(setlistYear("Kausi_2025")).toBe("2025");
    expect(setlistYear("Laulut 1–20255")).toBe("");
    expect(setlistYear("Perusohjelmisto")).toBe("");
  });

  it("puts those without a year first, then the newest year, by name inside a year", () => {
    const all = lists("Kevät 2024", "Äänet", "Joulu 2026", "Joulu 2024", "Alku");
    expect(byYear(all).map((g) => [g.year, g.lists.map((l) => l.name)])).toEqual([
      ["", ["Alku", "Äänet"]], ["2026", ["Joulu 2026"]], ["2024", ["Joulu 2024", "Kevät 2024"]]]);
    expect(byYear([])).toEqual([]);
  });

  it("finds every word typed, in any order and case", () => {
    const all = lists("Joulukonsertti 2024", "Joulukonsertti 2025", "Kevätkonsertti 2024");
    expect(findSetlists(all, " 2024 JOULU ").map((l) => l.name)).toEqual(["Joulukonsertti 2024"]);
    expect(findSetlists(all, "").length).toBe(3);
  });
});
