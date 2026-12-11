import type { Setlist } from "./api";
import { sortLocale } from "./i18n";

/** The year in a setlist's name ("Joulukonsertti 2025"; the last of several), or "" for none. */
export const setlistYear = (name: string) => (name.match(/\d+/g) ?? []).filter((n) => /^20\d\d$/.test(n)).at(-1) ?? "";

/**
 * Setlists in groups by the year in their names, newest first, and by name inside a year:
 * a choir has the same few concerts every year (#202). Those without a year, which are
 * not for one concert, come first under year "".
 */
export function byYear(lists: Setlist[]): { year: string; lists: Setlist[] }[] {
  const groups = new Map<string, Setlist[]>();
  for (const list of lists) {
    const year = setlistYear(list.name);
    groups.set(year, [...(groups.get(year) ?? []), list]);
  }
  return [...groups]
    .map(([year, all]) => ({ year, lists: all.sort((a, b) => a.name.localeCompare(b.name, sortLocale())) }))
    .sort((a, b) => (a.year && b.year ? Number(b.year) - Number(a.year) : a.year ? 1 : -1));
}

/** The setlists whose name has every word typed, in any order: "joulu 2024". */
export function findSetlists(lists: Setlist[], query: string): Setlist[] {
  const typed = query.trim().toLowerCase().split(/\s+/);
  return lists.filter((l) => typed.every((word) => l.name.toLowerCase().includes(word)));
}
