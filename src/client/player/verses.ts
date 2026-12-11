/**
 * Which verse's words each bar shows (#206): the same ones the singer in song-app sings
 * (musescore-choir-plugins, src/sing_song/unroll.py). The n-th time through a bar sings verse n;
 * where the bar has no verse n, the first one. A recording that sings a bar more times than the
 * score has verses for counts round again from the first verse, as a place carried between two
 * sounds does (timeline.ts); a verse the score has words for but does not repeat is still sung.
 *
 * A verse number in a score is not always a verse. When two parts share a staff, the lower
 * voice's words are often written as "verse 2" under the upper one's, and both are sung at once.
 * So the verses are counted for each voice of each bar on its own: a voice with one line of words
 * always shows it, whatever its number. And a bar with more lines of words than times it is
 * played keeps the lines no time round reaches on the page all the time: nothing sung may
 * go missing.
 */
import type { Pass } from "./timing";

/**
 * The verse a bar's voice shows the `round`-th time through, of the `verses` it has words for.
 * `rounds` is how many times the score itself plays the bar.
 */
export function verseFor(verses: number[], round: number, rounds: number): number {
  if (verses.includes(round)) return round;
  const again = ((round - 1) % Math.max(rounds, 1)) + 1;
  return verses.includes(again) ? again : Math.min(...verses);
}

/** The verses that none of the `rounds` times through a bar shows: they stay on the page all the time. */
export function unreached(verses: number[], rounds: number): number[] {
  const reached = new Set(Array.from({ length: Math.max(rounds, 1) }, (_, i) => verseFor(verses, i + 1, rounds)));
  return verses.filter((v) => !reached.has(v));
}

/** How many times each bar is played. */
export function timesPlayed(passes: Pass[]): Map<number, number> {
  const times = new Map<number, number>();
  for (const p of passes) times.set(p.measure, Math.max(times.get(p.measure) ?? 0, p.round));
  return times;
}

/**
 * Which time round each bar is shown as while play-through `index` sounds: the one it will next
 * be sung. But a bar sung since the music last jumped back keeps its words while it is on the
 * screen, and changes as the music jumps: words must not change before the singer's eyes (Eero's
 * pick, 2026-12-11; changing each bar as it ended was tried and dropped for that). `hidden`
 * tells which bars are off the screen; those change early, so the place the music jumps back to
 * has its words ready. While a practice loop runs (`loop`, play-throughs), what comes next is what
 * comes next in the loop.
 */
export function roundsAt(passes: Pass[], index: number, loop: { from: number; to: number } | null = null,
  hidden: (measure: number) => boolean = () => false): Map<number, number> {
  const rounds = new Map<number, number>();
  if (!passes.length) return rounds;
  const now = Math.min(Math.max(index, 0), passes.length - 1);
  const add = (from: number, to: number) => {
    for (let i = from; i <= to; i++) {
      const p = passes[i]!;
      if (!rounds.has(p.measure)) rounds.set(p.measure, p.round);
    }
  };
  add(now, now);
  const start = runStart(passes, now);
  for (let i = now - 1; i >= start; i--) {
    if (!hidden(passes[i]!.measure)) add(i, i);
  }
  if (loop && loop.from <= now && now <= loop.to) {
    add(now, loop.to);
    add(loop.from, now - 1);
  }
  add(now, passes.length - 1);
  // Never sung again: the words it was last sung with.
  for (let i = now - 1; i >= 0; i--) add(i, i);
  return rounds;
}

/** The play-through the music last jumped back at, before or at `index`: the bars sung since are on one run. */
export function runStart(passes: Pass[], index: number): number {
  let start = Math.min(Math.max(index, 0), passes.length - 1);
  while (start > 0 && passes[start - 1]!.measure < passes[start]!.measure) start--;
  return start;
}

/** One voice's words in one bar of one staff: `verses` are the numbers its words carry. */
export interface VoiceWords {
  staff: number;
  measure: number;
  voice: number;
  verses: number[];
  /** How many times the score itself plays the bar. */
  rounds: number;
}

/**
 * The line each verse of each voice goes on under the staff (0 is the top one). A voice's verses
 * share one. Voices sung at once whose words start from different numbers keep a line each, in
 * number order; the same voice with the same numbers keeps its line through the song, also in a
 * bar it sings alone. Verses no time round reaches go under those, a line each.
 */
export function wordLines(words: VoiceWords[]): (w: VoiceWords, verse: number) => number {
  const lowest = (w: VoiceWords) => Math.min(...w.verses);
  const key = (w: VoiceWords) => `${w.staff}/${w.voice}/${lowest(w)}`;
  const bars = new Map<string, VoiceWords[]>();
  const bar = (w: VoiceWords) => `${w.staff}/${w.measure}`;
  for (const w of words) {
    const list = bars.get(bar(w));
    if (list) list.push(w);
    else bars.set(bar(w), [w]);
  }
  // A line goes under every line that starts from a lower number in a bar it shares, so two
  // voices sung at once never get the same line, whatever the other bars give them (lower numbers first).
  const lines = new Map<string, number>();
  const shared = new Map<string, VoiceWords[][]>();
  for (const list of bars.values()) {
    for (const w of list) shared.set(key(w), [...(shared.get(key(w)) ?? []), list]);
  }
  const order = [...new Map(words.map((w) => [key(w), w])).values()].sort((a, b) => lowest(a) - lowest(b));
  for (const w of order) {
    const above = shared.get(key(w))!.flat().filter((o) => lowest(o) < lowest(w)).map((o) => lines.get(key(o))! + 1);
    lines.set(key(w), Math.max(0, ...above));
  }
  return (w, verse) => {
    if (!unreached(w.verses, w.rounds).includes(verse)) return lines.get(key(w)) ?? 0;
    const list = bars.get(bar(w)) ?? [w];
    const under = Math.max(...list.map((o) => lines.get(key(o)) ?? 0)) + 1;
    const extra = list.flatMap((o) => unreached(o.verses, o.rounds).map((v) => ({ o, v })));
    return under + extra.findIndex((e) => e.o === w && e.v === verse);
  };
}
