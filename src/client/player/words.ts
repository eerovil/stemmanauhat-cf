/**
 * The words under the score, one verse at a time (#206). OSMD writes every verse under the
 * last, a line each. Here all the verses of a voice are laid out on the same line, and each
 * bar's words are kept on a layer of their own over the score, with only the verse being sung
 * on the page (verses.ts). The notes are placed once, with room for every verse's words, so a
 * change of verse moves nothing and the score itself is never painted again.
 */
import { VexFlowMusicSheetCalculator, VexFlowMusicSheetDrawer } from "opensheetmusicdisplay";
import type { GraphicalLabel, GraphicalLine, GraphicalLyricEntry, GraphicalStaffEntry,
  OpenSheetMusicDisplay, StaffLine } from "opensheetmusicdisplay";
import { unreached, verseFor, wordLines, type VoiceWords } from "./verses";

type LyricsEntry = GraphicalLyricEntry["LyricsEntry"];

const SVG = "http://www.w3.org/2000/svg";

/** The line under the staff each syllable goes on (0 the top one); one not here goes where OSMD puts it. */
const lineOf = new WeakMap<LyricsEntry, number>();
/** The dashes and underscores drawn after a syllable. */
const marksOf = new WeakMap<GraphicalLyricEntry, (GraphicalLabel | GraphicalLine)[]>();
/** What was drawn for an underscore (OSMD keeps the drawing of a label only). */
const drawnLine = new WeakMap<GraphicalLine, Node>();

interface Calculator {
  /** The systems being laid out: the pages are made from them only afterwards. */
  musicSystems: { StaffLines: StaffLine[] }[];
  calculateSingleStaffLineLyricsPosition(line: StaffLine, verses: string[]): GraphicalStaffEntry[];
  calculateLyricsExtendsAndDashes(entries: GraphicalStaffEntry[]): void;
  calculateSingleLyricWord(entry: GraphicalLyricEntry): void;
  calculateLyricExtend(entry: GraphicalLyricEntry): void;
}
interface Drawer {
  drawGraphicalLine(line: GraphicalLine, width: number, color?: string): Node;
}

/**
 * OSMD makes its calculator and drawer itself, so their methods are wrapped. A score with no
 * alternate verses is in none of the maps above, and is drawn just as before.
 */
function wrapOsmd(): void {
  const calculator = VexFlowMusicSheetCalculator.prototype as unknown as Calculator;
  const position = calculator.calculateSingleStaffLineLyricsPosition;
  // OSMD picks a syllable's line by its verse number: give it the line's while it does.
  calculator.calculateSingleStaffLineLyricsPosition = function (line, verses) {
    const entries = line.Measures.flatMap((m) => m.staffEntries).flatMap((e) => e.LyricsEntries)
      .map((e) => e.LyricsEntry).filter((e) => lineOf.has(e));
    if (!entries.length) return position.call(this, line, verses);
    const own = entries.map((e) => e.VerseNumber);
    const set = (e: LyricsEntry, verse: string) => { (e as unknown as { verseNumber: string }).verseNumber = verse; };
    for (const e of entries) set(e, String(lineOf.get(e)! + 1));
    try {
      const lines = Math.max(...entries.map((e) => lineOf.get(e)!)) + 1;
      return position.call(this, line, Array.from({ length: lines }, (_, i) => String(i + 1)));
    } finally {
      entries.forEach((e, i) => set(e, own[i]!));
    }
  };

  // Which syllable each dash and underscore belongs to: the ones that appear while it is worked out.
  let lines: StaffLine[] = [];
  const all = calculator.calculateLyricsExtendsAndDashes;
  calculator.calculateLyricsExtendsAndDashes = function (entries) {
    const words = entries.flatMap((e) => e.LyricsEntries).filter((e) => lineOf.has(e.LyricsEntry));
    for (const e of words) marksOf.delete(e);
    lines = words.length ? (this.musicSystems ?? []).flatMap((s) => s.StaffLines) : [];
    all.call(this, entries);
    lines = [];
  };
  const owning = (method: (this: Calculator, entry: GraphicalLyricEntry) => void) =>
    function (this: Calculator, entry: GraphicalLyricEntry): void {
      const before = lines.map((l) => [l.LyricsDashes.length, l.LyricLines.length] as const);
      method.call(this, entry);
      const made = lines.flatMap((l, i) =>
        [...l.LyricsDashes.slice(before[i]![0]), ...l.LyricLines.slice(before[i]![1])]);
      if (made.length) marksOf.set(entry, [...marksOf.get(entry) ?? [], ...made]);
    };
  calculator.calculateSingleLyricWord = owning(calculator.calculateSingleLyricWord);
  calculator.calculateLyricExtend = owning(calculator.calculateLyricExtend);

  const drawer = VexFlowMusicSheetDrawer.prototype as unknown as Drawer;
  const draw = drawer.drawGraphicalLine;
  drawer.drawGraphicalLine = function (line, width, color) {
    const node = draw.call(this, line, width, color);
    if (node) drawnLine.set(line, node);
    return node;
  };
}
wrapOsmd();

/** One verse of one voice in one bar: its syllables, dashes and underscores. */
interface Verse {
  el: SVGGElement;
  /** Where its first syllable starts, in drawing units. */
  x: number;
}

/** One voice's words in one bar of one staff. */
interface Voice {
  measure: number;
  verses: Map<number, Verse>;
  shown: Set<number>;
}

/** A moving picture piece of the score, and the words over it (slide.ts). */
export interface WordTile {
  /** Its left edge and width in container pixels, from the drawing's left edge. */
  x: number;
  width: number;
  el: HTMLElement;
}

export class Words {
  /** Over the score, in its units. */
  private readonly layer = document.createElementNS(SVG, "svg");
  private voices: Voice[] = [];
  private rounds: Map<number, number> = new Map();
  /** How many times the sound playing now plays each bar, and the score itself does. */
  private times: Map<number, number> = new Map();
  private scoreTimes: Map<number, number> = new Map();
  /** Whether some voice has other words another time round; if not, OSMD's own drawing is left alone. */
  private alternates = false;
  private tiles: { x: number; svg: SVGSVGElement }[] = [];

  constructor(private readonly osmd: OpenSheetMusicDisplay, private readonly container: HTMLElement,
    private readonly songBar: (piece: number) => number) {
    this.layer.classList.add("words");
  }

  /** Works out the line each syllable goes on. After a song is loaded, before it is laid out; `times` is how often the score plays each bar. */
  load(times: Map<number, number>): void {
    this.times = this.scoreTimes = times;
    const found = new Map<string, VoiceWords & { entries: LyricsEntry[] }>();
    this.osmd.Sheet.SourceMeasures.forEach((bar, piece) => {
      const measure = this.songBar(piece);
      for (const at of bar.VerticalSourceStaffEntryContainers) {
        for (const staffEntry of at.StaffEntries) {
          for (const voiceEntry of staffEntry?.VoiceEntries ?? []) {
            for (const entry of voiceEntry.LyricsEntries.values()) {
              const staff = staffEntry.ParentStaff.idInMusicSheet;
              const voice = voiceEntry.ParentVoice?.VoiceId ?? 1;
              const key = `${staff}/${measure}/${voice}`;
              let w = found.get(key);
              if (!w) found.set(key, w = { staff, measure, voice, verses: [], rounds: times.get(measure) ?? 1, entries: [] });
              const verse = verseNumber(entry);
              if (!w.verses.includes(verse)) w.verses.push(verse);
              w.entries.push(entry);
            }
          }
        }
      }
    });
    const words = [...found.values()];
    this.alternates = words.some((w) => w.verses.length > 1);
    if (!this.alternates) return;
    const line = wordLines(words);
    for (const w of words) for (const e of w.entries) lineOf.set(e, line(w, verseNumber(e)));
  }

  /** Off the page while OSMD draws. */
  clear(): void {
    // The old pieces stay on the screen until the new layout's are drawn (slide.ts): their words go now.
    for (const t of this.tiles) t.svg.remove();
    this.layer.remove();
    this.layer.replaceChildren();
    this.tiles = [];
    this.voices = [];
  }

  /**
   * Takes the words out of the fresh drawing onto their layer, the verse being sung on the page.
   * Every bar's, also those with one verse: a picture of the score has not the page's fonts
   * (slide.ts), and one line of words must not be in two.
   */
  collect(): void {
    this.clear();
    if (!this.alternates) return;
    const voices = new Map<string, Voice>();
    this.osmd.GraphicSheet.MeasureList.forEach((staves, piece) => {
      const measure = this.songBar(piece);
      for (const m of staves) {
        if (!m?.PositionAndShape || !m.ParentStaff.ParentInstrument.Visible) continue;
        for (const entry of m.staffEntries.flatMap((e) => e.LyricsEntries)) {
          const nodes = [entry.GraphicalLabel.SVGNode, ...(marksOf.get(entry) ?? []).map((mark) =>
            "SVGNode" in mark ? mark.SVGNode : drawnLine.get(mark as GraphicalLine))]
            .filter((n): n is SVGElement => !!n);
          if (!nodes.length) continue;
          const key = `${m.ParentStaff.idInMusicSheet}/${measure}/${entry.LyricsEntry.Parent?.ParentVoice?.VoiceId ?? 1}`;
          let voice = voices.get(key);
          if (!voice) voices.set(key, voice = { measure, verses: new Map(), shown: new Set() });
          const number = verseNumber(entry.LyricsEntry);
          let verse = voice.verses.get(number);
          if (!verse) {
            const el = document.createElementNS(SVG, "g");
            el.dataset.bar = String(measure);
            el.dataset.verse = String(number);
            verse = { el, x: Infinity };
            voice.verses.set(number, verse);
          }
          verse.x = Math.min(verse.x, entry.GraphicalLabel.PositionAndShape.AbsolutePosition.x * 10);
          for (const n of nodes) verse.el.appendChild(n);
        }
      }
    });
    this.voices = [...voices.values()];
    for (const v of this.voices) this.put(v);
  }

  /** Lays the layer exactly over the drawing, as the highlight layer is. */
  place(viewBox: string, width: number, height: number, dx: number, dy: number): void {
    if (!this.alternates) return;
    this.container.appendChild(this.layer);
    this.layer.setAttribute("viewBox", viewBox);
    this.layer.style.width = `${width}px`;
    this.layer.style.height = `${height}px`;
    this.layer.style.transform = `translate(${dx}px, ${dy}px)`;
    this.into([]);
  }

  /**
   * Shows each bar's words for the time round `rounds` gives it, of the `times` the sound playing
   * now plays it. Only bars that change are touched.
   */
  show(rounds: Map<number, number>, times: Map<number, number>): void {
    this.rounds = rounds;
    this.times = times;
    for (const v of this.voices) {
      if (v.verses.size < 2) continue;
      const want = this.wanted(v);
      if (want.length !== v.shown.size || want.some((n) => !v.shown.has(n))) this.put(v, want);
    }
  }

  /**
   * Puts the words over the moving pieces of the score, each bar's on the piece it starts on, or
   * back on the one layer (no tiles): the layer is as wide as the song, too large for Firefox on
   * Android to move smoothly (slide.ts).
   */
  into(tiles: WordTile[]): void {
    for (const t of this.tiles) t.svg.remove();
    const [vbX = 0, vbY = 0, vbW = 1, vbH = 1] = (this.layer.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);
    const k = (parseFloat(this.layer.style.width) || 1) / vbW;
    this.tiles = this.alternates ? tiles.map((t) => {
      const svg = document.createElementNS(SVG, "svg");
      svg.classList.add("words");
      svg.setAttribute("viewBox", `${vbX + t.x / k} ${vbY} ${t.width / k} ${vbH}`);
      svg.style.width = `${t.width}px`;
      svg.style.height = this.layer.style.height;
      t.el.appendChild(svg);
      return { x: vbX + t.x / k, svg };
    }) : [];
    for (const v of this.voices) this.put(v);
  }

  private wanted(v: Voice): number[] {
    const verses = [...v.verses.keys()];
    if (verses.length < 2) return verses;
    const inScore = this.scoreTimes.get(v.measure) ?? 1;
    // A recording may leave a verse out that the score plays: that one is not shown either.
    const times = Math.max(this.times.get(v.measure) ?? 1, inScore);
    return [verseFor(verses, this.rounds.get(v.measure) ?? 1, inScore), ...unreached(verses, times)];
  }

  private put(v: Voice, want = this.wanted(v)): void {
    for (const n of v.shown) if (!want.includes(n)) v.verses.get(n)?.el.remove();
    v.shown = new Set(want);
    for (const n of want) {
      const verse = v.verses.get(n)!;
      let host = this.tiles[0]?.svg ?? this.layer;
      for (const t of this.tiles) if (t.x <= verse.x) host = t.svg;
      if (verse.el.parentNode !== host) host.appendChild(verse.el);
    }
  }
}

/** A word line's number as the file has it; one without a number counts as the first. */
function verseNumber(entry: LyricsEntry): number {
  return Number.parseInt(entry.VerseNumber, 10) || 1;
}
