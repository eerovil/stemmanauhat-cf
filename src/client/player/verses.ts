/**
 * Which verse's words each bar shows (#206): the same ones the singer in song-app sings
 * (musescore-choir-plugins, src/sing_song/unroll.py). The n-th time through a bar sings verse n;
 * where the bar has no verse n, the first one.
 *
 * A verse number in a score is not always a verse. When two parts share a staff, the lower
 * voice's words are often written as "verse 2" under the upper one's, and both are sung at once.
 * So the verses are counted for each voice of each bar on its own: a voice with one line of words
 * always shows it, whatever its number.
 */
import type { Pass } from "./timing";

/** The verse a bar's voice shows the `round`-th time through, of the `verses` it has words for. */
export function verseFor(verses: Iterable<number>, round: number): number | null {
  let lowest: number | null = null;
  for (const v of verses) {
    if (v === round) return v;
    if (lowest === null || v < lowest) lowest = v;
  }
  return lowest;
}

/** When a bar already sung changes to its next verse: as the music jumps back, or as the bar ends. */
export type VerseChange = "jump" | "ahead";

/**
 * Which time round each bar is shown as while play-through `index` sounds. A bar still ahead, or
 * sounding, is shown as it will next be sung. A bar already sung changes to its next verse at
 * once ("ahead"), or keeps its words until the music jumps back ("jump"). While a practice loop
 * runs (`loop`, play-throughs), what comes next is what comes next in the loop.
 */
export function roundsAt(passes: Pass[], index: number, change: VerseChange,
  loop: { from: number; to: number } | null = null): Map<number, number> {
  const rounds = new Map<number, number>();
  if (!passes.length) return rounds;
  const now = Math.min(Math.max(index, 0), passes.length - 1);
  const add = (from: number, to: number) => {
    for (let i = from; i <= to; i++) {
      const p = passes[i]!;
      if (!rounds.has(p.measure)) rounds.set(p.measure, p.round);
    }
  };
  if (change === "jump") {
    // The bars sung since the last jump back: the line the eye is on.
    let start = now;
    while (start > 0 && passes[start - 1]!.measure < passes[start]!.measure) start--;
    add(now, now);
    add(start, now - 1);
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

/** One voice's words in one bar of one staff: `verses` are the numbers its words carry. */
export interface VoiceWords {
  staff: number;
  measure: number;
  voice: number;
  verses: number[];
}

/**
 * The line each voice's words go on under the staff (0 is the top one), all its verses on the
 * same one. Voices sung at once whose words start from different numbers keep a line each, in
 * number order; the same voice with the same numbers keeps its line through the song, also in a
 * bar it sings alone.
 */
export function wordLines(words: VoiceWords[]): (w: VoiceWords) => number {
  const lowest = (w: VoiceWords) => Math.min(...w.verses);
  const key = (w: VoiceWords) => `${w.staff}/${w.voice}/${lowest(w)}`;
  const bars = new Map<string, VoiceWords[]>();
  for (const w of words) {
    const bar = `${w.staff}/${w.measure}`;
    const list = bars.get(bar);
    if (list) list.push(w);
    else bars.set(bar, [w]);
  }
  const lines = new Map<string, number>();
  for (const list of bars.values()) {
    const starts = [...new Set(list.map(lowest))].sort((a, b) => a - b);
    for (const w of list) lines.set(key(w), Math.max(lines.get(key(w)) ?? 0, starts.indexOf(lowest(w))));
  }
  return (w) => lines.get(key(w)) ?? 0;
}
