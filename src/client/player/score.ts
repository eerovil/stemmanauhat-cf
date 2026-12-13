import "@fontsource/tinos/400.css";
import "@fontsource/tinos/400-italic.css";
import "@fontsource/tinos/700.css";
import "@fontsource/tinos/700-italic.css";
import { KeyInstruction, OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import type { Focus } from "./part";
import { barAnchors, joinBars, xOnAnchors, type Anchor } from "./bar";
import { biggestStep, cappedTargets, MAX_RATIO, needsWidening, nextFactors } from "./spacing";
import { PinnedSignature } from "./pinned";
import { BarMap, splitLongBars } from "./split";
import { withLyrics } from "./vertical";
import { Words, type WordTile } from "./words";
import type { BarBox } from "./loop-handles";

/** OSMD lays out in units of 10 px at zoom 1. */
const UNIT = 10;
/**
 * The score's text font: Tinos, drawn with Times New Roman's widths, shipped with
 * the site. OSMD asks for Times New Roman, which Android does not have: it used
 * Noto Serif, about 18 % wider, and OSMD widened every bar whose lyrics then sat
 * a little tight, up to 2.5 times (#86). With the same font everywhere, a song is
 * laid out alike on every device.
 */
const SCORE_FONT = "Tinos";

/** About one notehead, in OSMD units. The cursor band is two of them, as in the videos. */
const NOTEHEAD = 1.3;

/** Loads the score font's four faces, with the Latin and Latin Extended letters songs use. */
async function loadScoreFont(): Promise<void> {
  const sample = "Aa\u00e4\u00f6\u00e5\u0161\u017e\u0151";
  await Promise.all(["", "italic ", "bold ", "italic bold "].map((style) =>
    document.fonts.load(`${style}16px ${SCORE_FONT}`, sample).catch(() => [])));
}

interface Sounding {
  /** Index of the part (MusicXML instrument) the note belongs to. */
  part: number;
  /** Its voice there, as the MusicXML numbers it: two parts can share a staff. */
  voice: number;
  start: number;
  end: number;
  el: SVGGElement;
}

interface Bar {
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  /** How long the bar plays, in quarters. */
  length: number;
  /** [beat in quarters, x], sorted by beat; the last one is the bar's end. */
  anchors: Anchor[];
  notes: Sounding[];
}

/**
 * The score drawn by OpenSheetMusicDisplay, and where each bar ended up on the
 * page, in pixels relative to the container, so a cursor can be drawn over it.
 * Outside this class a bar is the song's own (timing.json's); a long bar may be
 * drawn as several pieces (split.ts), which `pieces` translates to and from.
 */
/** OSMD's page width in the one-line view: room for any song on one line. */
const ONE_LINE_MAX_WIDTH = 10_000_000;

export class Score {
  private readonly osmd: OpenSheetMusicDisplay;
  /** One per drawn piece. */
  private bars: (Bar | undefined)[] = [];
  private pieces = new BarMap([]);
  /**
   * The sounding notes, copied in their highlight colour onto a layer of their
   * own over the score. Colouring the notes in the score itself made the browser
   * paint the whole score again at every note, which a phone cannot always do
   * within one frame, so the sliding line hitched each time the marker stepped.
   */
  private readonly highlights = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  private copies = new Map<Sounding, { el: SVGElement; copy: SVGGElement }>();
  /**
   * Firefox on Android: the lit notes as small separate drawings in this
   * element instead of the full-size layer, so they can move with the line
   * without making a large element move (see slide.ts).
   */
  private loose: HTMLElement | null = null;
  /** Drawing units to container pixels: x = (u - vbX) * k + dx. */
  private units = { vbX: 0, vbY: 0, k: 1, dx: 0, dy: 0 };
  /** Each part's staff, top to bottom with room for notes above and lyrics below. */
  private spans = new Map<number, { top: number; bottom: number }>();
  private noteWidth = 0;
  /** The clef, key and time signature pinned at the one-line view's left edge (signature.ts). */
  private pinned: PinnedSignature | null = null;

  /** The words, of the verse being sung in each bar (words.ts). */
  private readonly words: Words;

  /** Where the pinned signature is drawn: an element over the sliding line, set by the player. */
  set signatureHost(host: HTMLElement | null) {
    this.pinned = host ? new PinnedSignature(host) : null;
  }

  constructor(private readonly container: HTMLElement) {
    this.highlights.classList.add("highlights");
    this.highlights.setAttribute("aria-hidden", "true");
    this.osmd = new OpenSheetMusicDisplay(container, {
      autoResize: false,
      backend: "svg",
      drawTitle: false,
      drawSubtitle: false,
      drawComposer: false,
      drawLyricist: false,
      drawCredits: false,
      drawingParameters: "compacttight",
      defaultFontFamily: SCORE_FONT,
      // One graphical bar per bar in the file, so timing.json's indexes line up.
      autoGenerateMultipleRestMeasuresFromRestMeasures: false,
    });
    // The one-line view is as wide as OSMD's page limit allows; at its default (32767) a long
    // song (Katedralen, 351 bars: eeron-omat-taskit#104) wrapped into rows the player did not
    // follow. An SVG has no such limit.
    this.osmd.EngravingRules.SheetMaximumWidth = ONE_LINE_MAX_WIDTH;
    // OSMD leaves room after a short note with a long syllable, as wide as the syllable. In a
    // bar where several parts sing such notes at different beats the room adds up: bar 54 of a
    // real song came out 224 px per beat against about 100 (#127). Half the room drew it at 120
    // with no syllables overlapping. Less is no better: OSMD then stretches the whole bar instead.
    this.osmd.EngravingRules.LyricsXPaddingFactorForLongLyrics = 0.5;
    this.words = new Words(this.osmd, container, (piece) => this.pieces.fromPiece(piece, 0).measure);
  }

  async load(musicXml: string, visible?: boolean[]): Promise<void> {
    const { xml, starts } = splitLongBars(musicXml);
    this.pieces = new BarMap(starts);
    this.container.dataset.pieces = String(this.pieces.pieces);
    // OSMD measures the lyrics as it lays out: the font has to be there by then.
    await Promise.all([this.osmd.load(xml), loadScoreFont()]);
    this.words.load(this.timesPlayed);
    if (visible) this.applyVisible(visible);
    this.render();
  }

  /** Draws only the parts marked true (in MusicXML part order) and lays the score out again. */
  setVisible(visible: boolean[]): void {
    this.applyVisible(visible);
    // The graphical sheet is built from the visible parts, so build it again.
    this.osmd.updateGraphic();
    this.render();
  }

  private applyVisible(visible: boolean[]): void {
    this.osmd.Sheet.Instruments.forEach((instrument, i) => { instrument.Visible = visible[i] ?? true; });
  }

  /**
   * How long each bar really plays, in quarters, from timing.json (`barLengths`).
   * A bar it does not name falls back to its time signature.
   */
  barLengths = new Map<number, number>();
  /** How many times the score plays each bar, from timing.json (verses.ts). Set before `load`. */
  timesPlayed = new Map<number, number>();

  /** The singer's own note size; OSMD's zoom is this times `baseZoom`. */
  zoom = 1;
  /**
   * The note size at 100 %: smaller on a phone. Chosen by the screen's shorter
   * side, so it stays the same when a phone turns.
   */
  baseZoom = 1;
  /** The whole score on one line that scrolls sideways, as in the videos. */
  singleLine = false;

  setSingleLine(on: boolean): void {
    this.singleLine = on;
    this.render();
  }

  /** How much the drawing is stretched past its last layout (zoom without laying out again). */
  private stretch = 1;
  private renderedZoom = 1;
  private relayout: number | undefined;

  /**
   * Zooms at once by resizing the drawn score; laying it out again takes about
   * half a second on a real song. The one-line view never needs that. Page lines
   * do, to re-wrap, so they are laid out again once the clicking stops. A pinch
   * passes `relayout` false until the fingers lift: laying out mid-pinch would
   * replace the drawing the fingers are on, and the browser then sends the rest of
   * the pinch to a drawing no longer on the page (#151).
   */
  setZoom(zoom: number, relayout = true): void {
    this.zoom = zoom;
    this.stretch = zoom / this.renderedZoom;
    const svg = this.drawing();
    if (svg) {
      svg.style.width = `${Number(svg.getAttribute("width")) * this.stretch}px`;
      svg.style.height = `${Number(svg.getAttribute("height")) * this.stretch}px`;
    }
    this.version++;
    this.measure();
    window.clearTimeout(this.relayout);
    if (!this.singleLine && relayout) this.relayout = window.setTimeout(() => this.render(), 400);
  }

  /** Goes up on every layout, so anything measured from the last one knows to measure again. */
  version = 0;

  render(): void {
    window.clearTimeout(this.relayout);
    this.version++;
    this.stretch = 1;
    this.renderedZoom = this.zoom;
    this.osmd.setOptions({ renderSingleHorizontalStaffline: this.singleLine });
    this.baseZoom = Math.min(window.innerWidth, window.innerHeight) < 600 ? 0.9 : 1.2;
    this.osmd.Zoom = this.baseZoom * this.zoom;
    this.evenOut();
  }

  /** Extra layouts the bar widening took last time (0: the score was even already). */
  widenings = 0;
  /** Layouts the last drawing took in all: 1 when saved bar widths were right (#137). */
  layouts = 0;

  /** Saved bar widths for the one-line view, by which parts are drawn ("1101"), if any. */
  savedFactors?: (visible: string) => number[] | undefined;
  /** Called with the bar widths whenever the one-line view had to work them out. */
  onFactors?: (visible: string, factors: number[]) => void;

  /** Which parts are drawn, one digit per part: the key saved bar widths are kept under. */
  private visibleKey(): string {
    return this.osmd.Sheet.Instruments.map((i) => (i.Visible ? "1" : "0")).join("");
  }

  /**
   * Lays the score out, and in the one-line view widens the bars that would
   * scroll too fast for their neighbours (spacing.ts), as the videos do. OSMD
   * widens a bar by a factor, which does not map exactly onto its width, so it
   * is measured and corrected once. The page view keeps its own layout: it does
   * not scroll, and each line is stretched to the screen's width anyway.
   */
  private evenOut(): void {
    const measures = this.osmd.Sheet.SourceMeasures;
    // Laying out a long song takes seconds on a phone, and widening took up to three
    // layouts. Bar widths saved by an earlier opening make it one (#137). The one rule
    // for a saved set: it is used only if it lays out even, and after every opening the
    // server holds what the next opening will keep, or no widening at all. So a wrong set
    // costs one extra layout once, on the opening that replaces it.
    const key = this.visibleKey();
    const ones = measures.map(() => 1);
    const saved = this.singleLine ? this.savedFactors?.(key) : undefined;
    // A set of all ones is the song's own layout, the same as no set.
    const usable = saved?.length === measures.length && saved.some((f) => f !== 1) ? saved : undefined;
    let factors = usable ?? ones;
    const apply = () => measures.forEach((m, i) => { m.WidthFactor = factors[i] ?? 1; });
    apply();
    this.layout();
    this.layouts = 1;
    this.widenings = 0;
    if (this.singleLine) {
      if (usable) {
        if (keepable(factors, this.step())) return this.done();
        // Widening from a wrong set's widths would carry an over-wide bar into its
        // neighbours: start again from the song's own layout.
        factors = ones;
        apply();
        this.layout();
        this.layouts++;
      }
      const want = cappedTargets(this.travels(), this.lengths());
      let before: { factors: number[]; have: number[] } | undefined;
      while (this.widenings < 2 && needsWidening(this.travels(), want)) {
        const have = this.travels();
        const next = nextFactors(factors, have, want, before);
        before = { factors, have };
        factors = next;
        apply();
        this.layout();
        this.widenings++;
        this.layouts++;
      }
      // A result the next opening would drop is not saved: the song's own layout is, so
      // that opening widens once more as before, rather than also laying out a dropped set.
      const store = keepable(factors, this.step()) ? factors : ones;
      if (!sameFactors(saved, store) && !(saved === undefined && store === ones)) this.onFactors?.(key, store);
    }
    this.done();
  }

  private step(): number {
    return biggestStep(this.travels(), this.lengths());
  }

  private done(): void {
    this.buildPinned();
    this.container.dataset.layouts = String(this.layouts);
    // Which parts are drawn and how many bars, as the saved widths are keyed and counted.
    this.container.dataset.visible = this.visibleKey();
    this.container.dataset.measures = String(this.osmd.Sheet.SourceMeasures.length);
    this.container.dataset.widenings = String(this.widenings);
    this.container.dataset.step = this.step().toFixed(3);
    // Each bar's drawn width per beat, for the tests: the step above is measured
    // the way the widening measures, so it cannot catch a mistake in that (#75).
    this.container.dataset.widths = this.bars
      .map((bar) => (bar ? ((bar.x1 - bar.x0) / Math.max(bar.length, 1)).toFixed(1) : "")).join(" ");
  }

  /** Copies the signs the one-line view pins; the page view draws them on every line already. */
  private buildPinned(): void {
    if (!this.pinned) return;
    if (!this.singleLine) { this.pinned.clear(); return; }
    this.pinned.build(this.drawing(), this.bars.length, (bar, row) => this.keySize(bar, row));
    this.pinned.fit(this.units.k, this.size.height);
  }

  /**
   * How many sharps or flats the key a bar starts has, on its `row`-th drawn staff. A key
   * change also draws naturals cancelling the old key, which belong to that bar only.
   */
  private keySize(bar: number, row: number): number | undefined {
    const drawn = this.osmd.GraphicSheet.MeasureList[bar]
      ?.filter((m) => m && m.PositionAndShape && m.ParentStaff.ParentInstrument.Visible);
    const m = drawn?.[row];
    const entry = m?.parentSourceMeasure?.FirstInstructionsStaffEntries[m.ParentStaff.idInMusicSheet];
    const key = entry?.Instructions.find((i) => i instanceof KeyInstruction) as KeyInstruction | undefined;
    return key ? Math.abs(key.Key) : undefined;
  }

  /**
   * Shows the signs in force at the left edge of the one-line view, which is scrolled by
   * `offset` pixels and moved down by `vertical`; `playhead` is where the note being sung is,
   * `handles` where the practice loop's handles are on screen (their centres).
   */
  /** The widest pinned signs in pixels at this zoom; 0 in the page view or with none. */
  signatureWidth(): number {
    return this.singleLine ? this.pinned?.widest() ?? 0 : 0;
  }

  /** Whether the pinned signs may show at all at this zoom (playheadAt in signature.ts). */
  set pinnedOn(on: boolean) {
    if (this.pinned) this.pinned.enabled = on;
  }

  pin(offset: number, vertical: number, playhead: number, handles: number[] = []): void {
    this.pinned?.show(offset, vertical, playhead, this.noteWidth + 4, handles);
  }

  private layout(): void {
    this.words.clear();
    this.osmd.render();
    this.words.collect();
    // OSMD may reuse the SVG element: drop any stretch a zoom left on it.
    const svg = this.drawing();
    if (svg) { svg.style.width = ""; svg.style.height = ""; }
    this.measure();
  }

  /** How far the music travels through each bar: its first note to where the next bar's begins. */
  private travels(): number[] {
    return this.bars.map((bar) => (bar ? bar.anchors[bar.anchors.length - 1]![1] - bar.anchors[0]![1] : 0));
  }

  private lengths(): number[] {
    return this.bars.map((bar) => bar?.length ?? 0);
  }

  /** OSMD's drawing of the score (not the highlight layer). */
  private drawing(): SVGSVGElement | null {
    return this.container.querySelector("svg:not(.highlights)");
  }

  /**
   * The video's beat marker: a translucent band two noteheads wide that steps to
   * each new note as it starts, rather than sliding between them.
   */
  marker(songMeasure: number, songBeat: number): { x0: number; x1: number; top: number; bottom: number } | null {
    const { piece, beat } = this.pieces.toPiece(songMeasure, songBeat);
    const bar = this.bars[piece];
    if (!bar) return null;
    const onsets = bar.anchors.slice(0, -1);
    let x = onsets[0]![1];
    for (const [b, ax] of onsets) if (b <= beat + 1e-6) x = ax;
    // OSMD places a staff entry at its notehead's centre.
    const centre = x;
    return { x0: centre - this.noteWidth, x1: centre + this.noteWidth, top: bar.top, bottom: bar.bottom };
  }

  singingStaff(measure: number, beat: number, part: number) {
    const { piece } = this.pieces.toPiece(measure, beat);
    const instrument = this.osmd.Sheet.Instruments[part];
    const staff = this.osmd.GraphicSheet.MeasureList[piece]?.find(m => m?.ParentStaff.ParentInstrument === instrument);
    if (!instrument?.Visible || !staff?.PositionAndShape) return null;
    const gap = this.noteWidth / NOTEHEAD;
    return { top: staff.PositionAndShape.AbsolutePosition.y * gap + this.units.dy, gap };
  }

  /** Where a staff is, with the lyrics under it, by MusicXML part, in container pixels (meaningful in the one-line view). */
  partSpan(part: number): { top: number; bottom: number } | null {
    return this.spans.get(part) ?? null;
  }

  /** The drawn score's width in pixels. */
  /** Measured with the layout, not on every call: reading it forces the browser to lay the page out. */
  private size = { width: 0, height: 0 };

  get width(): number {
    return this.size.width;
  }

  /** The drawn score's height in pixels. */
  get height(): number {
    return this.size.height;
  }

  /**
   * Where the music is, sliding smoothly between notes: what the one-line view
   * scrolls by, so the page moves evenly while the marker steps from note to note.
   */
  xAt(songMeasure: number, songBeat: number): number | null {
    const { piece, beat } = this.pieces.toPiece(songMeasure, songBeat);
    const bar = this.bars[piece];
    if (!bar) return null;
    return xOnAnchors(bar.anchors, beat);
  }

  /**
   * Colours the notes sounding at this bar and beat, as the videos do: your part's
   * notes full blue, everyone else's a lighter blue. On a staff two parts share, yours
   * are the notes in your voices. Returns how many are lit.
   */
  light(songMeasure: number | null, songBeat: number, focus: Focus): number {
    const mine = (n: Sounding) => n.part === focus.staff && (!focus.voices || focus.voices.includes(n.voice));
    const at = songMeasure === null ? null : this.pieces.toPiece(songMeasure, songBeat);
    const bar = at ? this.bars[at.piece] : undefined;
    const beat = at?.beat ?? songBeat;
    const now = bar ? bar.notes.filter((n) => n.start <= beat + 1e-6 && beat < n.end - 1e-6) : [];
    for (const [n, lit] of this.copies) {
      if (!now.includes(n)) { lit.el.remove(); this.copies.delete(n); }
    }
    for (const n of now) {
      let lit = this.copies.get(n);
      if (!lit) {
        const copy = n.el.cloneNode(true) as SVGGElement;
        for (const el of [copy, ...copy.querySelectorAll("[id]")]) el.removeAttribute("id");
        lit = { el: copy, copy };
        if (this.loose) {
          lit.el = this.looseDrawing(n.el, copy);
          this.loose.appendChild(lit.el);
        } else {
          this.highlights.appendChild(copy);
        }
        this.copies.set(n, lit);
      }
      lit.copy.classList.toggle("lit-focus", mine(n));
      lit.copy.classList.toggle("lit-other", !mine(n));
    }
    return now.length;
  }

  /** Puts the lit notes in `target` as small drawings, or back in the score's own layer (null). */
  highlightInto(target: HTMLElement | null): void {
    if (target === this.loose) return;
    for (const lit of this.copies.values()) lit.el.remove();
    this.copies = new Map();
    this.loose = target;
  }

  /** Shows each song bar's words for the time round `rounds` gives it, of the `times` it is played (verses.ts). */
  showRounds(rounds: Map<number, number>, times: Map<number, number>): void {
    this.words.show(rounds, times);
  }

  /** Puts the words over these moving pieces of the score, or back on their own layer (none). */
  wordsInto(tiles: WordTile[]): void {
    this.words.into(tiles);
  }

  /** A small SVG holding just this note, placed over it in container pixels. */
  private looseDrawing(note: SVGGElement, copy: SVGGElement): SVGSVGElement {
    const bb = note.getBBox();
    const pad = 4;
    const { vbX, vbY, k, dx, dy } = this.units;
    const box = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    box.classList.add("lit-note");
    box.setAttribute("viewBox", `${bb.x - pad} ${bb.y - pad} ${bb.width + 2 * pad} ${bb.height + 2 * pad}`);
    box.style.left = `${(bb.x - pad - vbX) * k + dx}px`;
    box.style.top = `${(bb.y - pad - vbY) * k + dy}px`;
    box.style.width = `${(bb.width + 2 * pad) * k}px`;
    box.style.height = `${(bb.height + 2 * pad) * k}px`;
    box.appendChild(copy);
    return box;
  }

  /** Every drawn bar piece with its song bar, in container pixels, in drawing order (the loop's handles, #152). */
  barBoxes(): BarBox[] {
    const out: BarBox[] = [];
    this.bars.forEach((bar, i) => {
      if (bar) out.push({ measure: this.pieces.fromPiece(i, 0).measure, x0: bar.x0, x1: bar.x1, top: bar.top, bottom: bar.bottom });
    });
    return out;
  }

  /** The bar under a point in container pixels. */
  barAt(x: number, y: number): number | null {
    for (let i = 0; i < this.bars.length; i++) {
      const bar = this.bars[i];
      if (bar && x >= bar.x0 && x <= bar.x1 && y >= bar.top && y <= bar.bottom) return this.pieces.fromPiece(i, 0).measure;
    }
    return null;
  }

  /**
   * The note under a tap in the page view, in container pixels: the nearest note
   * of the bar tapped, or null off the staves. Lyrics just below count as the staff.
   */
  noteAt(x: number, y: number): { measure: number; beat: number } | null {
    let found: { measure: number; bar: Bar; distance: number } | null = null;
    this.bars.forEach((bar, measure) => {
      if (!bar || x < bar.x0 || x > bar.x1) return;
      const distance = y < bar.top ? bar.top - y : y > bar.bottom ? y - bar.bottom : 0;
      if (distance > bar.bottom - bar.top || (found && found.distance <= distance)) return;
      found = { measure, bar, distance };
    });
    if (!found) return null;
    const { measure, bar } = found as { measure: number; bar: Bar };
    let beat = bar.anchors[0]![0];
    let gap = Infinity;
    for (const [b, ax] of bar.anchors.slice(0, -1)) {
      if (Math.abs(ax - x) < gap) { gap = Math.abs(ax - x); beat = b; }
    }
    return this.pieces.fromPiece(measure, beat);
  }

  private measure(): void {
    const svg = this.drawing();
    const box = this.container.getBoundingClientRect();
    const svgBox = svg?.getBoundingClientRect() ?? box;
    this.size = svg ? { width: svgBox.width, height: svgBox.height } : { width: 0, height: 0 };
    const dx = svgBox.left - box.left;
    const dy = svgBox.top - box.top;
    const scale = UNIT * this.osmd.Zoom * this.stretch;
    const px = (u: number, offset: number) => u * scale + offset;
    this.noteWidth = NOTEHEAD * scale;
    // The highlight layer lies exactly over the drawing, in the same units, and
    // starts empty after every layout. OSMD may clear the container: put it back.
    const layer = this.highlights;
    this.container.appendChild(layer);
    layer.replaceChildren();
    for (const lit of this.copies.values()) lit.el.remove();
    this.copies = new Map();
    layer.setAttribute("viewBox", svg?.getAttribute("viewBox")
      ?? `0 0 ${svg?.getAttribute("width") ?? 0} ${svg?.getAttribute("height") ?? 0}`);
    layer.style.width = `${svgBox.width}px`;
    layer.style.height = `${svgBox.height}px`;
    layer.style.transform = `translate(${dx}px, ${dy}px)`;
    const [vbX = 0, vbY = 0, vbW = svgBox.width || 1] = (layer.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);
    this.units = { vbX, vbY, k: svgBox.width / (vbW || 1), dx, dy };
    this.words.place(layer.getAttribute("viewBox")!, svgBox.width, svgBox.height, dx, dy);
    this.pinned?.fit(this.units.k, svgBox.height);
    this.spans = new Map();
    const instruments = this.osmd.Sheet.Instruments;

    this.bars = this.osmd.GraphicSheet.MeasureList.map((staves, index) => {
      // A hidden part's bars stay in the list, undrawn at position 0: skip them.
      const drawn = staves.filter((m) => m && m.PositionAndShape && m.ParentStaff.ParentInstrument.Visible);
      if (!drawn.length) return undefined;
      const first = drawn[0]!.PositionAndShape;
      const last = drawn[drawn.length - 1]!.PositionAndShape;
      const x0 = px(first.AbsolutePosition.x, dx);
      const x1 = px(first.AbsolutePosition.x + first.Size.width, dx);
      const song = this.pieces.fromPiece(index, 0).measure;
      const length = this.pieces.pieceLength(index, this.barLengths.get(song) ?? null)
        ?? (drawn[0]!.parentSourceMeasure?.Duration?.RealValue ?? 1) * 4;

      const byBeat = new Map<number, number>();
      const notes: Sounding[] = [];
      for (const m of drawn) {
        const part = instruments.indexOf(m.ParentStaff.ParentInstrument);
        const staffY = m.PositionAndShape.AbsolutePosition.y;
        const span = this.spans.get(part);
        const top = px(staffY - 3, dy);
        const bottom = px(staffY + 9, dy);
        this.spans.set(part, { top: Math.min(span?.top ?? top, top), bottom: Math.max(span?.bottom ?? bottom, bottom) });
        for (const entry of m.staffEntries) {
          const beat = entry.relInMeasureTimestamp.RealValue * 4;
          const x = px(entry.PositionAndShape.AbsolutePosition.x, dx);
          // A whole-bar rest is drawn in the middle of its bar, not where the bar's
          // time begins. Counted, it made a bar of rests look half as wide as it is,
          // so the widening doubled it (#75). A bar of only rests starts at its left
          // edge (barAnchors), as the videos measured it.
          const restOnly = entry.graphicalVoiceEntries.every((voice) =>
            voice.notes.every((note) => note.sourceNote.IsWholeMeasureRest || note.sourceNote.isWholeRest()));
          if (!restOnly) byBeat.set(beat, Math.min(byBeat.get(beat) ?? x, x));
          for (const voice of entry.graphicalVoiceEntries) {
            for (const note of voice.notes) {
              // Every VexFlow note can give its SVG group; the type only promises a GraphicalNote.
              const el = (note as unknown as { getSVGGElement?: () => SVGGElement | undefined })
                .getSVGGElement?.();
              if (!el) continue;
              const voiceId = voice.parentVoiceEntry?.ParentVoice?.VoiceId ?? 1;
              notes.push({ part, voice: voiceId, start: beat, end: beat + note.sourceNote.Length.RealValue * 4, el });
            }
          }
        }
      }
      const anchors = barAnchors(byBeat, length, x0, x1);

      return {
        x0, x1,
        length,
        top: px(first.AbsolutePosition.y - 1.5, dy),
        bottom: px(last.AbsolutePosition.y + 5.5, dy),
        anchors,
        notes,
      };
    });
    joinBars(this.bars);
    this.spans = withLyrics(this.spans, dy + svgBox.height);
  }
}

/** The widest bar factor the server keeps (src/worker/layouts.ts). */
const MAX_SAVED_FACTOR = 10;

/**
 * Whether bar widths that laid out with this biggest step are kept when saved. The
 * widening stops a few percent short of the cap, so a set that ended so is kept, not
 * corrected again on every opening.
 */
function keepable(factors: number[], step: number): boolean {
  return step <= MAX_RATIO * 1.05 && factors.every((f) => f <= MAX_SAVED_FACTOR);
}

function sameFactors(a: number[] | undefined, b: number[]): boolean {
  return a !== undefined && a.length === b.length && a.every((f, i) => f === b[i]);
}
